//! One row per eligible line and selection. The transport contains only three
//! unsigned integers: selection, publisher and ratio in ten-thousandths.
use std::collections::HashMap;
use std::io::{self, BufRead, Write};

type Publishers = HashMap<u32, Vec<u32>>;

fn median(values: &mut [u32]) -> u32 {
    values.sort_unstable();
    let mid = values.len() / 2;
    if values.len() % 2 == 1 {
        return values[mid];
    }
    // Round a half tick toward even. Avoid overflowing a + b.
    let a = values[mid - 1];
    let distance = values[mid] - a;
    let floor = a + distance / 2;
    floor + (distance & floor & 1)
}

fn summarize(mut groups: Publishers, minimum: usize) -> (usize, Option<u32>) {
    let n = groups.len();
    let value = (n >= minimum).then(|| {
        // The published statistic rounds once within a publisher and once
        // across publishers. Publishers with more rows get the same weight.
        let mut centers: Vec<_> = groups.values_mut().map(|v| median(v)).collect();
        median(&mut centers)
    });
    (n, value)
}

fn calculate(
    mut input: impl BufRead,
    mut output: impl Write,
    count: usize,
    minimum: usize,
) -> Result<(), Box<dyn std::error::Error>> {
    if minimum < 3 {
        return Err("a county median requires at least three publishers".into());
    }
    let mut selections = Vec::new();
    selections.try_reserve_exact(count)?;
    selections.resize_with(count, Publishers::new);
    let mut row = String::new();
    while input.read_line(&mut row)? > 0 {
        let mut parts = row.trim_end().split(',');
        let id: usize = parts.next().ok_or("missing selection")?.parse()?;
        let publisher = parts.next().ok_or("missing publisher")?.parse()?;
        let value = parts.next().ok_or("missing value")?.parse()?;
        if parts.next().is_some() {
            return Err("extra field".into());
        }
        selections
            .get_mut(id)
            .ok_or("unknown selection")?
            .entry(publisher)
            .or_default()
            .push(value);
        row.clear();
    }
    for (id, groups) in selections.into_iter().enumerate() {
        let (n, value) = summarize(groups, minimum);
        write!(output, "{id},{n},")?;
        if let Some(v) = value {
            write!(output, "{}.{:04}", v / 10000, v % 10000)?;
        }
        writeln!(output)?;
    }
    output.flush()?;
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let count = args.next().ok_or("expected selection count")?.parse()?;
    let minimum = args.next().ok_or("expected publisher minimum")?.parse()?;
    if args.next().is_some() {
        return Err("unexpected arguments".into());
    }
    calculate(
        io::stdin().lock(),
        io::BufWriter::new(io::stdout().lock()),
        count,
        minimum,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn half_even_is_exact_at_both_ends_of_the_range() {
        assert_eq!(median(&mut [0, 1]), 0);
        assert_eq!(median(&mut [1, 2]), 2);
        assert_eq!(median(&mut [u32::MAX, u32::MAX - 1]), u32::MAX - 1);
        assert_eq!(median(&mut [8, 2, 1]), 2);
    }

    #[test]
    fn empty_withheld_and_rounded_results_stay_distinct() {
        let rows = b"1,1,9\n2,1,0\n2,1,1\n1,2,0\n2,2,1\n2,3,0\n2,4,8\n3,1,0\n3,2,3\n3,3,4\n";
        let mut out = Vec::new();
        calculate(&rows[..], &mut out, 4, 3).unwrap();
        assert_eq!(out, b"0,0,\n1,2,\n2,4,0.0000\n3,3,0.0003\n");
    }

    #[test]
    fn invalid_input_cannot_publish_partial_results() {
        for bad in ["1,0,3", "0,0,-1", "0,0,0.1", "0,9", "0,1,2,3"] {
            let mut out = Vec::new();
            assert!(calculate(bad.as_bytes(), &mut out, 1, 3).is_err());
            assert!(out.is_empty());
        }
        assert!(calculate(&b""[..], Vec::new(), 1, 2).is_err());
    }
}
