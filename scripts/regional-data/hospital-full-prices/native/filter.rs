// Keep a superset of possible code hits. Python owns all code-system and price decisions.
use aho_corasick::AhoCorasick;
use serde::{Deserialize, Serialize};
use serde_json::{value::RawValue, Deserializer};
use std::io::{self, Read, Write};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Shard<'a> {
    #[serde(borrow)]
    rows: Vec<Row<'a>>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Row<'a> {
    #[serde(borrow)]
    n: &'a RawValue,
    #[serde(borrow)]
    c: &'a RawValue,
    #[serde(borrow)]
    v: &'a RawValue,
}

fn candidates(raw: &str, patterns: &AhoCorasick) -> bool {
    // An escape can hide a digit. Contiguous digits catch both numeric and padded DRG codes.
    raw.contains('\\') || patterns.is_match(raw)
}

fn filter(data: &[u8], patterns: &AhoCorasick, out: impl io::Write) -> serde_json::Result<()> {
    let mut input = Deserializer::from_slice(data).into_iter::<Shard>();
    let mut results = Vec::new();
    while let Some(shard) = input.next() {
        let mut rows = shard?.rows;
        let total = rows.len();
        rows.retain(|row| candidates(row.c.get(), patterns));
        results.push((input.byte_offset(), total, rows.len(), rows));
    }
    serde_json::to_writer(out, &results)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let codes: Vec<_> = std::env::args().skip(1).collect();
    if codes.is_empty() || codes.iter().any(String::is_empty) {
        return Err("missing service codes".into());
    }
    let patterns = AhoCorasick::new(codes)?;
    let mut data = Vec::new();
    io::stdin().read_to_end(&mut data)?;
    let mut out = io::BufWriter::new(io::stdout().lock());
    filter(&data, &patterns, &mut out)?;
    out.flush()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retain_candidates_including_escaped_integer_and_padded_codes() {
        let codes = AhoCorasick::new(["470", "71250"]).unwrap();
        for value in [
            r#"[[470,"MS-DRG"]]"#,
            r#"[["000470","DRG"]]"#,
            r#"[["\u003470","DRG"]]"#,
            r#"[["　71250　","CPT"]]"#,
        ] {
            assert!(candidates(value, &codes));
        }
        assert!(!candidates(r#"[["71251","CPT"]]"#, &codes));
    }

    #[test]
    fn preserve_raw_decimals_and_count_each_shard() {
        let data =
            br#"{"rows":[]}{"rows":[{"n":1,"c":[["470","DRG"]],"v":[1.00000000000000001]}]}"#;
        let codes = AhoCorasick::new(["470"]).unwrap();
        let mut bytes = Vec::new();
        filter(data, &codes, &mut bytes).unwrap();
        let out = String::from_utf8(bytes).unwrap();
        assert!(out.starts_with("[[11,0,0,[]],"));
        assert!(out.contains("1.00000000000000001"));
        assert!(filter(&data[..data.len() - 1], &codes, io::sink()).is_err());
    }
}
