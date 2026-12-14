-- Windows Lite only. The sidecar runs with public/pob-lua as working directory.
local ffi = require("ffi")
ffi.cdef[[
unsigned int GetSystemDirectoryA(char *, unsigned int);
int CreateDecompressor(uint32_t, void *, void **);
int Decompress(void *, const void *, size_t, void *, size_t, size_t *);
int CloseDecompressor(void *);
int CryptHashCertificate2(const uint16_t *, uint32_t, void *, const uint8_t *, uint32_t, uint8_t *, uint32_t *);
]]
local dir = ffi.new("char[260]")
local n = ffi.C.GetSystemDirectoryA(dir, ffi.sizeof(dir))
assert(n > 0 and n < ffi.sizeof(dir), "Cannot locate Windows system directory")
local cabinet = ffi.load(ffi.string(dir) .. "\\cabinet.dll")
local crypt = ffi.load(ffi.string(dir) .. "\\crypt32.dll")
local sha256 = ffi.new("uint16_t[7]", 83, 72, 65, 50, 53, 54, 0) -- L"SHA256"
local packed = {}

function packed.read(path, offset, length, size, digest)
	local failure = "Invalid NSH Lua data: " .. path
	assert(offset >= 0 and length > 0 and length < size and size <= 8 * 1024 * 1024
		and offset + length <= 64 * 1024 * 1024, failure)
	local file = assert(io.open("nsh-data-v1.lzms", "rb"))
	local block = file:seek("set", offset) and file:read(length)
	file:close()
	assert(block and #block == length, failure)

	local data = ffi.new("uint8_t[?]", size)
	local written = ffi.new("size_t[1]")
	local handle = ffi.new("void *[1]")
	assert(cabinet.CreateDecompressor(5, nil, handle) ~= 0, failure) -- COMPRESS_ALGORITHM_LZMS
	local ok = cabinet.Decompress(handle[0], block, length, data, size, written)
	cabinet.CloseDecompressor(handle[0])
	assert(ok ~= 0 and written[0] == size, failure)

	local hash = ffi.new("uint8_t[32]")
	local bytes = ffi.new("uint32_t[1]", 32)
	assert(crypt.CryptHashCertificate2(sha256, 0, nil, data, size, hash, bytes) ~= 0 and bytes[0] == 32, failure)
	local hex = ffi.string(hash, 32):gsub(".", function(c) return string.format("%02x", c:byte()) end)
	assert(hex == digest, failure)
	return ffi.string(data, size)
end

function packed.load(path, offset, length, size, digest, ...)
	local source = packed.read(path, offset, length, size, digest)
	return assert(loadstring(source, "@" .. path, "t"))(...)
end

return packed
