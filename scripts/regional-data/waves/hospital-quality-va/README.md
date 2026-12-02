# Veterans Health Administration quality comparisons

The VA Community Care Comparison (VAC3) workbooks describe the reporting VA medical center. The regional files cover Coatesville and Philadelphia. Each row preserves the measure, the hospital cell and its unit, the quarter of publication, and the benchmarks and qualifiers in that row. A blank hospital cell remains unavailable even when a comparison value is present. VA identifies starred benchmarks as means. The workbook and its accompanying measure-date documentation give the methods and measurement periods.

The quarter identifies the release. Where the workbook gives a VA measurement window in month/year format, the Commons period uses that window. Older releases supply measure dates in separate files in the linked archive. The original names of the ZIP member and spreadsheet cell appear in each record. FY2021 through FY2025 include four quarterly releases per year. FY2026 includes the published first quarter.

Run `python3 -B scripts/regional-data/waves/hospital-quality-va/project.py /workspace/path/to/cache` to reproduce the records. The six VA catalog entries in `inputs.json` document their public-domain dedication, publisher download and reviewed SHA-256.
