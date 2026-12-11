"""Read published HRSA covered entity audit tables without contact fields."""

from datetime import datetime
from hashlib import sha256
from html.parser import HTMLParser
import re

AUDIT_ID = re.compile(r'\b[A-Z]{2,5}\d{4,8}(?:-\d+)?[A-Z0-9]*\b')
CLOSURE = re.compile(r'audit closure date\s*:\s*([a-z]+ \d{1,2}, \d{4})', re.IGNORECASE)
FINDING_LABELS = (
    (r'no adverse findings', 'No adverse findings'),
    (r'group purchasing organization', 'Group purchasing organization use'),
    (r'not meet 340B eligibility|eligible for participation|ineligible.*hospital', 'Hospital eligibility threshold'),
    (r'incorrect 340B (?:OPAIS|database)', 'OPAIS registration or reporting deficiency'),
    (r'offsite outpatient facilit(?:y|ies) (?:was|were) not listed',
     'Off-site outpatient facilities missing from registry'),
    (r'DSH percentage|disproportionate share percentage', 'Disproportionate share percentage entry'),
    (r'classification', 'Hospital classification entry'),
    (r'care cost report|cost reporting period', 'Medicare cost reporting information'),
    (r'grant number', 'Grant number entry'),
    (r'diversion', 'Diversion'),
    (r'auditable records', 'Insufficient auditable records'),
    (r'did not provide contract pharmacy oversight', 'Insufficient contract pharmacy oversight'),
    (r'without (?:a )?written contract', 'Written pharmacy agreement missing'),
    (r'medicaid exclusion file', 'Medicaid Exclusion File discrepancy'),
    (r'billed medicaid while not listed', 'Medicaid billed outside the exclusion file listing'),
    (r'duplicate discounts', 'Duplicate discount prevention finding'),
)
SANCTION_LABELS = (
    (r'repayment to manufacturers', 'Manufacturer repayment'),
    (r'(?:termination|remove).*off-?site outpatient', 'Outpatient facility termination'),
    (r'termination of contract pharmac', 'Contract pharmacy termination'),
    (r'covered entity removed', 'Removal of covered entity'),
    (r'termination of ineligible grant', 'Grant-associated site termination'),
    (r'termination.*ineligible (?:child|hospital) site', 'Child site termination'),
)


def plain(value):
    return ' '.join(value.split())


class AuditTable(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []
        self.table = self.row = self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == 'table':
            if self.table is not None:
                raise ValueError('Unexpected nested audit table')
            self.table = []
        if self.table is None:
            return
        if tag == 'tr':
            self.row = []
        elif tag in ('td', 'th') and self.row is not None:
            self.cell = []
        elif self.cell is not None and tag in ('br', 'div', 'li', 'p'):
            self.cell.append('\n')

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if self.table is None:
            return
        if tag in ('td', 'th') and self.cell is not None:
            self.row.append(''.join(self.cell).strip())
            self.cell = None
        elif tag == 'tr':
            if self.row:
                self.table.append(self.row)
            self.row = None
        elif tag == 'table':
            if self.table and len(self.table[0]) == 6 and plain(self.table[0][1]) == '340B ID':
                if self.rows:
                    raise ValueError('Expected one covered entity audit table')
                self.rows = self.table[1:]
            self.table = None


def categories(value, rules):
    return [label for pattern, label in rules if re.search(pattern, value, re.IGNORECASE)]


def summary(year, row_number, cells, ids):
    name, _, state, findings, sanction, cap = cells
    name = re.split(r'\n|\bcontact information\b', name, flags=re.IGNORECASE)[0].strip()
    findings, sanction, cap = map(plain, (findings, sanction, cap))
    adverse = categories(findings, FINDING_LABELS)
    if not adverse:
        adverse = ['See HRSA finding']
    # A statement that no duplicate discounts occurred is distinct from a duplicate discount finding.
    if 'duplicate discounts did not occur' in findings.lower() and 'Duplicate discount prevention finding' in adverse:
        adverse.remove('Duplicate discount prevention finding')
    sanctions = categories(sanction, SANCTION_LABELS)
    if not sanctions and sanction.lower() not in ('none', 'n/a', ''):
        sanctions = ['See HRSA sanction']
    when = CLOSURE.search(cap)
    statuses = (
        (r'cap implemented', 'Implemented'),
        (r'cap approved', 'Approved'),
        (r'^pending', 'Pending'),
        (r'^n/a', 'Not applicable'),
        (r'public letter', 'Public letter posted'),
        (r'termination of contract pharmac', 'Contract pharmacy termination'),
    )
    status = categories(cap, statuses)
    item = {
        'audit_fiscal_year': year,
        'table_row': row_number,
        'audited_340b_ids': ids,
        'facility_name_as_reported': plain(name),
        'audit_state': state.upper(),
        'findings': adverse,
        'sanctions': sanctions,
        'corrective_action_status': status[0] if status else None,
        'audit_closed_on': datetime.strptime(when[1], '%B %d, %Y').date().isoformat() if when else None,
    }
    if 'duplicate discounts did not occur' in (findings + ' ' + cap).lower():
        item['duplicate_discount_determination'] = 'HRSA reports that duplicate discounts did not occur'
    return item


def extract(path, spec, regional):
    body = path.read_bytes()
    if sha256(body).hexdigest() != spec['sha256']:
        raise ValueError(f'Unexpected SHA-256 for {path.name}')
    html = body.decode('utf-8')
    audit = AuditTable()
    audit.feed(html)
    audit.close()
    year = spec['audit_fiscal_year']
    if not audit.rows:
        raise ValueError(f'FY{year}: no HRSA audit rows')
    total = re.search(r'Results posted for ([\d,]+) audits', html, re.IGNORECASE)
    posted_count = int(total[1].replace(',', '')) if total else None
    if posted_count is not None and posted_count != len(audit.rows):
        raise ValueError(f'FY{year}: expected {posted_count} audit rows, found {len(audit.rows)}')
    rows = []
    interstate = set()
    for num, cells in enumerate(audit.rows, start=1):
        if len(cells) != 6:
            raise ValueError(f'FY{year}: unexpected audit table structure at row {num}')
        raw_ids = plain(cells[1]).upper()
        ids = list(dict.fromkeys(AUDIT_ID.findall(raw_ids)))
        state = plain(cells[2]).upper()
        matches = tuple(identifier for identifier in ids if identifier in regional)
        if not matches:
            continue
        if any(regional[identifier]['fields']['state'] != state for identifier in matches):
            interstate.update(matches)
            continue
        rows.append(summary(year, num, cells, ids))
    return rows, {
        'published_table_rows': len(audit.rows),
        'hrsa_reported_audits': posted_count,
        'matched_region_rows': len(rows),
        'exact_ids_excluded_for_state_conflict': sorted(interstate),
    }
