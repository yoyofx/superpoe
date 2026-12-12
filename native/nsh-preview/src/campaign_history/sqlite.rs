use std::{
    ffi::{CStr, CString, c_char, c_int, c_void},
    path::Path,
    ptr::{self, NonNull},
};

const OPEN_READONLY: c_int = 1;
const OPEN_URI: c_int = 0x40;
const INTEGER: c_int = 1;
const TEXT: c_int = 3;
const NULL: c_int = 5;

#[cfg_attr(windows, link(name = "winsqlite3"))]
#[cfg_attr(target_os = "macos", link(name = "sqlite3"))]
unsafe extern "C" {
    fn sqlite3_open_v2(
        filename: *const c_char,
        db: *mut *mut c_void,
        flags: c_int,
        vfs: *const c_char,
    ) -> c_int;
    fn sqlite3_close(db: *mut c_void) -> c_int;
    fn sqlite3_errmsg(db: *mut c_void) -> *const c_char;
    fn sqlite3_prepare_v2(
        db: *mut c_void,
        sql: *const c_char,
        len: c_int,
        statement: *mut *mut c_void,
        tail: *mut *const c_char,
    ) -> c_int;
    fn sqlite3_finalize(statement: *mut c_void) -> c_int;
    fn sqlite3_step(statement: *mut c_void) -> c_int;
    fn sqlite3_column_type(statement: *mut c_void, column: c_int) -> c_int;
    fn sqlite3_column_int64(statement: *mut c_void, column: c_int) -> i64;
    fn sqlite3_column_text(statement: *mut c_void, column: c_int) -> *const u8;
    fn sqlite3_column_bytes(statement: *mut c_void, column: c_int) -> c_int;
}

pub(super) struct Connection(NonNull<c_void>);

impl Connection {
    pub(super) fn open_copy(path: &Path) -> Result<Self, String> {
        let mut uri = url::Url::from_file_path(path).map_err(|_| "Invalid SQLite copy path")?;
        // This private, checkpointed copy has no writers or SQLite sidecars.
        // Even with a WAL-format header SQLite can read it without creating -wal/-shm.
        uri.set_query(Some("immutable=1"));
        let filename = CString::new(uri.as_str()).map_err(|error| error.to_string())?;
        let mut db = ptr::null_mut();
        // SQLite returns a connection on many errors too; own it before checking the code.
        let code = unsafe {
            sqlite3_open_v2(
                filename.as_ptr(),
                &mut db,
                OPEN_READONLY | OPEN_URI,
                ptr::null(),
            )
        };
        let connection = Self(NonNull::new(db).ok_or("Could not open the campaign SQLite copy")?);
        if code != 0 {
            return Err(format!(
                "Could not open the campaign SQLite copy: {}",
                connection.error()
            ));
        }
        Ok(connection)
    }

    pub(super) fn prepare(&self, sql: &CStr) -> Result<Statement<'_>, String> {
        let mut statement = ptr::null_mut();
        // The connection and the NUL-terminated SQL are live for this call.
        let code = unsafe {
            sqlite3_prepare_v2(
                self.0.as_ptr(),
                sql.as_ptr(),
                -1,
                &mut statement,
                ptr::null_mut(),
            )
        };
        if code != 0 {
            return Err(self.error());
        }
        Ok(Statement {
            raw: NonNull::new(statement).ok_or("Empty campaign SQLite statement")?,
            connection: self,
        })
    }

    fn error(&self) -> String {
        // SQLite owns this message as long as the connection is alive and undisturbed.
        unsafe { CStr::from_ptr(sqlite3_errmsg(self.0.as_ptr())) }
            .to_string_lossy()
            .into_owned()
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        // Any statement borrows this connection and has already been finalized.
        unsafe { sqlite3_close(self.0.as_ptr()) };
    }
}

pub(super) struct Statement<'a> {
    raw: NonNull<c_void>,
    connection: &'a Connection,
}

impl Statement<'_> {
    pub(super) fn next(&mut self) -> Result<bool, String> {
        // This is a live SQLite statement tied to its connection.
        match unsafe { sqlite3_step(self.raw.as_ptr()) } {
            100 => Ok(true),  // SQLITE_ROW
            101 => Ok(false), // SQLITE_DONE
            _ => Err(self.connection.error()),
        }
    }

    fn column_type(&self, column: c_int) -> c_int {
        // Callers use known column indices of a query with a current row.
        unsafe { sqlite3_column_type(self.raw.as_ptr(), column) }
    }

    pub(super) fn number(&self, column: c_int) -> Result<u64, String> {
        if self.column_type(column) != INTEGER {
            return Err("Expected an integer in the campaign SQLite row".into());
        }
        // Reading a typed integer does not mutate other columns in this row.
        let value = unsafe { sqlite3_column_int64(self.raw.as_ptr(), column) };
        if !(0..=9_007_199_254_740_991).contains(&value) {
            return Err("Campaign SQLite integer is out of range".into());
        }
        Ok(value as u64)
    }

    pub(super) fn optional_number(&self, column: c_int) -> Result<Option<u64>, String> {
        if self.column_type(column) == NULL {
            return Ok(None);
        }
        self.number(column).map(Some)
    }

    pub(super) fn text(&self, column: c_int) -> Result<&str, String> {
        if self.column_type(column) != TEXT {
            return Err("Expected text in the campaign SQLite row".into());
        }
        // Read the UTF-8 size after requesting the text pointer. Both refer to the current row.
        let data = unsafe { sqlite3_column_text(self.raw.as_ptr(), column) };
        if data.is_null() {
            return Err(self.connection.error());
        }
        let length = unsafe { sqlite3_column_bytes(self.raw.as_ptr(), column) } as usize;
        // The bytes remain valid while this statement is borrowed (it cannot step or finalize).
        let bytes = unsafe { std::slice::from_raw_parts(data, length) };
        std::str::from_utf8(bytes).map_err(|error| error.to_string())
    }

    pub(super) fn optional_text(&self, column: c_int) -> Result<Option<&str>, String> {
        if self.column_type(column) == NULL {
            return Ok(None);
        }
        self.text(column).map(Some)
    }
}

impl Drop for Statement<'_> {
    fn drop(&mut self) {
        // This statement owns its handle, and its connection still exists.
        unsafe { sqlite3_finalize(self.raw.as_ptr()) };
    }
}
