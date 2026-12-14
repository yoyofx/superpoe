use std::{fs, io::Write, path::Path};

use flate2::{Compression, write::GzEncoder};
use serde_json::{Value, json};

use super::{read_planner_asset, read_tree_data};

fn read(directory: &Path, path: &str) -> Result<Value, String> {
    read_planner_asset(directory, &json!({ "path": path }))
}

fn write_gzip(path: &Path, content: &[u8]) {
    let file = fs::File::create(path).unwrap();
    let mut encoder = GzEncoder::new(file, Compression::fast());
    encoder.write_all(content).unwrap();
    encoder.finish().unwrap();
}

#[test]
fn planner_reads_compressed_translations_and_falls_back_to_plain_files() {
    let directory = tempfile::tempdir().unwrap();
    let translations = directory.path().join("Translate/zh-rCN");
    fs::create_dir_all(&translations).unwrap();
    let path = "/data/Translate/zh-rCN/tree_dn.csv";
    fs::write(translations.join("tree_dn.csv"), "plain").unwrap();
    assert_eq!(read(directory.path(), path).unwrap(), "plain");

    write_gzip(
        &translations.join("tree_dn.csv.gz"),
        "compressed".as_bytes(),
    );
    assert_eq!(read(directory.path(), path).unwrap(), "compressed");
    assert_eq!(
        read(directory.path(), "/data/Translate/zh-rCN/missing.csv").unwrap(),
        Value::Null
    );

    fs::write(directory.path().join("skill-catalog.json"), "plain catalog").unwrap();
    write_gzip(
        &directory.path().join("skill-catalog.json.gz"),
        b"compressed catalog",
    );
    assert_eq!(
        read(directory.path(), "/data/skill-catalog.json").unwrap(),
        "compressed catalog"
    );
}

#[test]
fn brotli_translation_takes_precedence_and_rejects_corruption_and_oversize() {
    let directory = tempfile::tempdir().unwrap();
    let translations = directory.path().join("Translate/ko-KR");
    fs::create_dir_all(&translations).unwrap();
    write_gzip(&translations.join("test.csv.gz"), b"legacy");
    let file = translations.join("test.csv.br");
    let load = || read(directory.path(), "/data/Translate/ko-KR/test.csv");
    // Node brotliCompressSync fixtures: UTF-8 text and 8,000,001 copies of 'x'.
    let text = [
        11, 6, 128, 229, 142, 139, 231, 188, 169, 32, 235, 178, 136, 236, 151, 173, 3,
    ];
    fs::write(&file, text).unwrap();
    assert_eq!(load().unwrap(), "压缩 번역");
    fs::write(&file, &text[..8]).unwrap();
    assert!(load().is_err());
    let oversized = [155, 0, 18, 122, 248, 37, 240, 226, 177, 64, 64, 55, 65, 15];
    fs::write(&file, oversized).unwrap();
    assert_eq!(load().unwrap_err(), "File exceeds the supported size");
}

#[test]
fn tree_reads_versioned_gzip_and_rejects_bad_versions_or_streams() {
    let directory = tempfile::tempdir().unwrap();
    let read = |version| read_tree_data(directory.path(), &json!({ "version": version }));
    fs::write(directory.path().join("tree-web-0_5.json"), "plain").unwrap();
    assert_eq!(read("0_5").unwrap(), "plain");
    let path = directory.path().join("tree-web-0_5.json.gz");
    write_gzip(&path, b"compressed");
    assert_eq!(read("0_5").unwrap(), "compressed");
    assert!(read("../0_5").is_err());
    assert!(read("0_4").is_err());
    fs::write(path, b"invalid").unwrap();
    assert!(read("0_5").is_err());
}

#[test]
fn planner_rejects_invalid_paths_and_corrupt_gzip() {
    let directory = tempfile::tempdir().unwrap();
    for path in [
        "/data/Translate/zh-rCN/test.csv.br",
        "/data/Translate/zh-rCN/test.csv.gz",
        "/data/Translate/zh-rCN/../test.csv",
        "/data/Translate/en-US/test.csv",
        "/data/../../secret.csv",
    ] {
        assert!(read(directory.path(), path).is_err(), "{path}");
    }
    let translations = directory.path().join("Translate/zh-rTW");
    fs::create_dir_all(&translations).unwrap();
    fs::write(translations.join("test.csv"), "plain").unwrap();
    fs::write(translations.join("test.csv.gz"), "not gzip").unwrap();
    assert!(read(directory.path(), "/data/Translate/zh-rTW/test.csv").is_err());
}

#[test]
fn planner_limits_decompressed_translation_size() {
    let directory = tempfile::tempdir().unwrap();
    let translations = directory.path().join("Translate/ko-KR");
    fs::create_dir_all(&translations).unwrap();
    write_gzip(&translations.join("test.csv.gz"), &vec![b'x'; 8_000_001]);
    assert_eq!(
        read(directory.path(), "/data/Translate/ko-KR/test.csv").unwrap_err(),
        "File exceeds the supported size"
    );
}

#[test]
fn planner_decodes_every_staged_translation_in_manifest_order() {
    let app = Path::new(env!("CARGO_MANIFEST_DIR"));
    let directory = app.join("target/tree/data");
    let source = app.join("../../public/data/Translate");
    let manifest = read(&directory, "/data/Translate/translation-files.json").unwrap();
    let expected = fs::read_to_string(source.join("translation-files.json")).unwrap();
    assert_eq!(manifest, expected);
    let index: Value = serde_json::from_str(&expected).unwrap();
    for (language, files) in index["languages"].as_object().unwrap() {
        for entry in files.as_array().unwrap() {
            let name = entry.as_str().unwrap();
            let path = format!("/data/Translate/{language}/{name}");
            let original = fs::read_to_string(source.join(language).join(name)).unwrap();
            assert_eq!(read(&directory, &path).unwrap(), original, "{path}");
        }
    }
}
