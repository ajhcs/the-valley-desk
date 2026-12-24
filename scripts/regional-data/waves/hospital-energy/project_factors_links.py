#!/usr/bin/env python3
"""Rebuild records-portfolio-manager-emission-factors.jsonl and records-portfolio-manager-property-hospital-links.jsonl.

Usage: python3 -B project_factors_links.py records.jsonl OUT_DIR
(records.jsonl is the benchmark snapshot beside this file; the factor figures were read from the dated editions of the
EPA Portfolio Manager 'Greenhouse Gas Emissions Technical Reference', Figure 3 and Figure 5, kept as PDFs with their hashes in the lane's raw manifest.)
"""
import json, os, statistics, sys, collections

PM = 'https://portfoliomanager.energystar.gov/pdf/reference/Emissions.pdf'
WAYBACK = 'https://web.archive.org/web/%s/' + PM
# edition label, archive snapshot time (None = the PDF EPA serves today), eGRID data edition printed in the PDF, RFCE kg CO2e/MBtu, US average, district steam (US)
EDITIONS = [
    ('August 2015', '20150905081501', None, 133.87, 164.63, 66.40),
    ('August 2016', '20161129123704', None, 114.68, 151.80, 66.40),
    ('August 2019', '20200606211915', 'eGRID2016', 101.31, 133.49, 66.40),
    ('August 2020', '20201021181304', 'eGRID2018', 95.71, 126.67, 66.40),
    ('August 2021', '20211026210512', 'eGRID2019', 92.85, 118.21, 66.40),
    ('August 2022', '20220901040307', 'eGRID2020', 87.12, 109.35, 66.40),
    ('August 2023', '20240518065344', 'eGRID2021', 89.86, 113.93, 66.40),
    ('August 2024', '20250309172005', 'eGRID2022', 87.76, 109.99, 66.40),
    ('August 2025', None, 'eGRID2023', 79.65, 102.48, 66.40),
]
GAS, STEAM = 53.11, 66.40  # kg CO2e per MBtu, Portfolio Manager Figure 1 / Figure 3

def implied(rows):
    """Electricity factor that reproduces each city-reported emissions figure, by report year (reports with no fuel oil)."""
    by = collections.defaultdict(list)
    for r in rows:
        if r['record_type'] != 'building-energy-benchmark':
            continue
        f = r['fields']; y = r['period_start'][:4]
        if y == '2013' or not f['electricity_kbtu'] or f['fuel_oil_no_2_kbtu'] or f['total_ghg_emissions_metric_tons_co2e'] is None:
            continue
        by[y].append((f['total_ghg_emissions_metric_tons_co2e'] * 1000 - GAS * (f['natural_gas_kbtu'] or 0) / 1000 - STEAM * (f['district_steam_kbtu'] or 0) / 1000) / (f['electricity_kbtu'] / 1000))
    return {y: (round(statistics.median(v), 2), len(v)) for y, v in sorted(by.items())}

def factor_records(rows):
    imp = implied(rows)
    out = []
    for label, snap, egrid, rfce, nat, steam in EDITIONS:
        years = sorted(y for y, (m, n) in imp.items() if abs(m - rfce) <= 0.05)
        url = (WAYBACK % snap) if snap else PM
        out.append({
            'id': 'hospital-energy:pm-factor:' + label.lower().replace(' ', '-'), 'source_id': 'portfolio-manager-emission-factors',
            'subject_id': 'portfolio-manager:egrid-rfce', 'subject_type': 'emission-factor', 'record_type': 'published-grid-electricity-factor',
            'period_start': label.split()[1], 'period_end': label.split()[1], 'county_fips': None, 'status': 'reported',
            'source_record_id': 'edition-' + label.lower().replace(' ', '-'), 'source_url': url,
            'source_locator': 'Greenhouse Gas Emissions Technical Reference, ' + label + ' edition, Figure 5 (electricity, RFCE row), Figure 3 (district steam)',
            'fields': {
                'edition': label, 'egrid_subregion': 'RFCE', 'egrid_subregion_name': 'Mid Atlantic (eastern Pennsylvania and New Jersey)',
                'egrid_data_edition_printed_in_pdf': egrid, 'electricity_kg_co2e_per_mbtu': rfce, 'us_average_electricity_kg_co2e_per_mbtu': nat,
                'district_steam_kg_co2e_per_mbtu': steam, 'unit': 'kg CO2e per million Btu of site energy',
                'status': 'published factor',
                'city_report_years_whose_calculated_factor_matches': years,
                'calculated_check': 'Median electricity factor that reproduces each city-reported emissions figure, from reports with no fuel oil, natural gas %s and steam %s kg per MBtu: %s' % (GAS, STEAM, '; '.join('%s: %s (%d reports)' % (y, m, n) for y, (m, n) in imp.items() if y in years)),
            }})
    return out

# Property to hospital card. kind: same-hospital (property is the hospital), campus (a campus or site of that hospital), building (a building within the hospital's campus),
# not-a-card (no site hospital card).  evidence: what supports it (a CMS Provider of Services address, or a name only).
L = {}
def link(pm, ccn, kind, evidence, note=None, series=None):
    L[pm] = dict(ccn=ccn, kind=kind, evidence=evidence, note=note, series=series)
ADDR = 'address in the city file matches the CMS Provider of Services (Q3 2026) address for CCN %s'
link('5075386', '390115B', 'campus', ADDR % '390115B (4900 Frankford Avenue)', 'Jefferson Frankford, formerly Aria Health Frankford; a unit of CCN 390115 (Jefferson Health – Northeast).', 'frankford')
link('3884114', '390115B', 'campus', ADDR % '390115B (4900 Frankford Avenue)', 'Same site as 5075386 under the Aria Health name.', 'frankford')
link('5763567', '390115', 'campus', 'name only: Torresdale campus of Aria Health, now Jefferson Health – Northeast (CCN 390115)', 'Two 2024 filings share this number; see quality marks on the records.', 'torresdale')
link('3788324', '390115', 'campus', 'name only: Aria Health – Torresdale, same address (10800 Knights Road) as 5763567', 'Same site as 5763567 under the earlier name.', 'torresdale')
link('3969865', '390027', 'building', 'name and address: Boyer Pavilion, 3500 block of North Broad Street, next to the Temple University Hospital superblock (3401 North Broad Street, CMS address of 399806)', 'Building of the Temple University Hospital campus.')
link('4455534', '394023', 'same-hospital', ADDR % '394023 (4200 Monument Road)', None, 'belmont')
link('3877421', '394023', 'same-hospital', ADDR % '394023 (4200 Monument Road)', 'Earlier name of the same address.', 'belmont')
link('3892164', '390312', 'same-hospital', ADDR % '390312 (1331 East Wyoming Avenue)', 'Cancer Treatment Centers of America, Philadelphia; closed 2021-06-28. The address later reports as Temple Women Health (56095592).', 'wyoming')
link('3892172', '390312', 'same-hospital', ADDR % '390312 (1331 East Wyoming Avenue)', 'Same site and name as 3892164, filed under a second number in 2018.', 'wyoming')
link('56095592', '390027', 'campus', 'address: 1331 East Wyoming Avenue is the CMS enrollment address listed for CCN 390027 (Temple University Hospital)', 'Same address as the former CTCA hospital (3892164, 3892172).', 'wyoming')
link('2848414', '390111', 'building', 'name only: Perelman Center for Advanced Medicine, 3400 Civic Center Boulevard, a building on the Hospital of the University of Pennsylvania campus (CMS address 3400 Spruce Street)', 'Outpatient building. Doubtful steam figures in 2023 and 2024.')
link('4470406', '390026', 'same-hospital', ADDR % '390026 (8835 Germantown Avenue)', 'Chestnut Hill Hospital; the owner changed over 2013–2024 and the owner at each date was not reviewed.')
link('26661143', None, 'not-a-card', 'no matching CMS address in the site: 1 Convention Avenue, 19104', 'No hospital card; classified as hospital in the city file. Needs review.')
link('70175892', '390174', 'campus', 'name only: Curtis, Main and Thompson buildings of Thomas Jefferson University, Center City', 'Combined 2024 report for the three buildings that also file separately (3635906, 3632497).', 'jefferson-center-city')
link('36990268', '390027', 'campus', 'name: Episcopal Hospital, 100 East Lehigh Avenue, a campus of Temple University Hospital', None, 'episcopal')
link('3584304', '390027', 'campus', 'name: Temple Episcopal Hospital, 100 East Lehigh Avenue', None, 'episcopal')
link('16375858', '390027', 'campus', 'name: Temple Episcopal Hospital, 100 East Lehigh Avenue', None, 'episcopal')
link('3762393', '390142', 'same-hospital', ADDR % '390142 (5501 Old York Road)', 'Jefferson Einstein Philadelphia Hospital.')
link('3774255', '394027', 'same-hospital', ADDR % '394027 (561 Fairthorne Avenue)', 'Fairmount Behavioral Health System; the city file spells it Fairmont.')
link('3685966', '394008', 'same-hospital', ADDR % '394008 (4641 Roosevelt Boulevard)')
link('3635424', '390174', 'building', 'address: 111 South 11th Street is the CMS address of the Thomas Jefferson University Hospital transplant center (399810)', 'Gibbon Building, Jefferson Center City campus.', 'jefferson-center-city')
link('3641702', '390174', 'building', 'address: 117 South 11th Street, next to 111 South 11th Street (CMS address of 399810)', 'Foerderer Pavilion, Jefferson Center City campus.', 'jefferson-center-city')
link('3641686', '390174', 'building', 'name only: JHN Building, 900 Walnut Street, Jefferson Center City campus', None, 'jefferson-center-city')
link('3635906', '390174', 'building', 'name only: Main Building, 132 South 10th Street, Jefferson Center City campus', 'Reported again inside the combined 2024 report 70175892.', 'jefferson-center-city')
link('3632497', '390174', 'building', 'name only: Thompson Building, 1020 Sansom Street, Jefferson Center City campus', 'Reported again inside the combined 2024 report 70175892.', 'jefferson-center-city')
link('3668258', None, 'not-a-card', 'no matching CMS provider at 801 West Girard Avenue in the site', 'Girard Medical Center, 2014–2015 only; no card.')
link('3788596', '390290', 'same-hospital', ADDR % '390290 (230 North Broad Street)', 'Hahnemann University Hospital; closed 2019-09-06. Its last report is 2017.')
link('21529135', '390111', 'campus', 'name: HUP 54th Street, 5301 Cedar Avenue; the site holds this campus as pa:campus-hup-cedar under CCN 390111', 'Same site as Mercy Philadelphia Hospital (2492942).', 'cedar')
link('26708335', '390111', 'campus', 'name: HUP Cedar, 501 South 54th Street; campus pa:campus-hup-cedar under CCN 390111', None, 'cedar')
link('2492942', None, 'not-a-card', 'address: 501 South 54th Street, the site later called HUP Cedar (26708335)', 'Mercy Philadelphia Hospital, 2013–2018, a different owner from HUP Cedar. The site has no card for the Mercy CCN; do not add its years to HUP.', 'cedar')
link('2848103', '390111', 'campus', ADDR % '399808 (3400 Spruce Street), the Hospital of the University of Pennsylvania', 'HUP main campus.', 'hup-main')
link('3890837', '390080', 'same-hospital', ADDR % '390080 (7600 Central Avenue)', 'Jeanes Hospital; closed 2020-02-01, successor Temple University Hospital (390027).')
link('3668944', '392027', 'same-hospital', 'name: Kindred Hospital Philadelphia, 6129 Palmetto Street (site card 392027)', 'Not the veterans hospital: the city file also names property 1066282 only "Philadelphia".')
link('20658976', '393038', 'same-hospital', ADDR % '393038 (1513 Race Street)', None, 'magee')
link('3971353', '393038', 'same-hospital', ADDR % '393038 (1513 Race Street)', None, 'magee')
link('3656490', '390174', 'campus', 'address: 2301 South Broad Street is a CMS enrollment address of CCN 390174 (Thomas Jefferson University Hospital)', 'Methodist Hospital campus.')
link('3824648', '390204', 'same-hospital', ADDR % '390204 (2601 Holme Avenue)')
link('41101992', '390304', 'same-hospital', 'name and address: Roxborough Memorial Hospital, 5800 Ridge Avenue (site card 390304)', None, 'roxborough')
link('3782770', '390304', 'same-hospital', 'name and address: Roxborough Memorial Hospital, 5800 Ridge Avenue (site card 390304)', None, 'roxborough')
link('3117180', '392050', 'campus', ADDR % '392050 (1800 Lombard Street)', 'Penn Medicine at Rittenhouse; the same building holds Good Shepherd Penn Partners (392050) and Penn rehabilitation unit 39T111.')
link('2867268', '390223', 'same-hospital', ADDR % '390223 (51 North 39th Street)')
link('2561862', '390226', 'same-hospital', ADDR % '390226 (800 Spruce Street)')
link('1066282', '39009F', 'same-hospital', ADDR % '39009F (University and Woodland Avenues)', 'Philadelphia VA Medical Center. Continues as 19585124 in 2021.', 'va-philadelphia')
link('19585124', '39009F', 'same-hospital', 'name: Philadelphia VA Medical Center, 3900 Woodland Avenue (CMS address of 39009F is University and Woodland Avenues)', 'Continues property 1066282 (2013–2020).', 'va-philadelphia')
link('29295658', '393309', 'same-hospital', ADDR % '393309 (3551 North Broad Street)', None, 'shriners')
link('3959476', '393309', 'same-hospital', ADDR % '393309 (3551 North Broad Street)', None, 'shriners')
link('3760930', '393307', 'same-hospital', ADDR % '393307 (160 East Erie Avenue)')
link('3668849', '390132', 'same-hospital', ADDR % '390132 (1600 West Girard Avenue)', 'St. Joseph\'s Hospital; closed 2016-03-31.')
link('3997483', '390027', 'campus', 'address: 3401 North Broad Street is the CMS address of the Temple University Hospital transplant center (399806)', 'Temple University Hospital superblock.', 'tuh-superblock')
link('69679993', '390027', 'campus', 'address: 3401 North Broad Street (CMS address of 399806)', 'Temple University Hospital superblock, same site as 3997483.', 'tuh-superblock')
link('1328441', '393303', 'same-hospital', 'address: 34th Street and Civic Center Boulevard is the CMS address of the Children\'s Hospital of Philadelphia transplant center (399812)')

def link_records(rows):
    props = {}
    for r in rows:
        if r['record_type'] != 'building-energy-benchmark':
            continue
        f = r['fields']; p = props.setdefault(f['portfolio_manager_id'], {'names': set(), 'addresses': set(), 'years': set(), 'zip': f['postal_code']})
        p['names'].add(f['property_name']); p['addresses'].add(f['street_address']); p['years'].add(r['period_start'][:4])
    missing = set(props) - set(L)
    if missing or set(L) - set(props):
        raise SystemExit('unreviewed: %s; reviewed but absent: %s' % (sorted(missing), sorted(set(L) - set(props))))
    out = []
    for pm, p in sorted(props.items()):
        k = L[pm]; ys = sorted(p['years'])
        out.append({
            'id': 'hospital-energy:property-link:' + pm, 'source_id': 'portfolio-manager-property-hospital-links',
            'subject_id': 'portfolio-manager:' + pm, 'subject_type': 'property', 'record_type': 'property-hospital-link',
            'period_start': ys[0], 'period_end': ys[-1], 'county_fips': '42101', 'status': 'reported', 'source_record_id': pm,
            'source_url': 'https://opendataphilly.org/datasets/large-building-energy-benchmarking-data/',
            'source_locator': 'Philadelphia large building energy benchmarking, property %s; review of 2026-12-23 against CMS Provider of Services Q3 2026 addresses' % pm,
            'fields': {
                'portfolio_manager_id': pm, 'names_as_reported': sorted(p['names']), 'addresses_as_reported': sorted(p['addresses']), 'report_years': ys,
                'hospital_ccn': k['ccn'], 'relation': k['kind'], 'evidence': k['evidence'], 'note': k['note'], 'series_key': k['series'],
                'owner_at_time': 'not reviewed' if k['ccn'] else None,
                'review_status': 'reviewed by address' if 'address' in k['evidence'] else 'reviewed by name only' if k['ccn'] else 'no card',
            }})
    return out

if __name__ == '__main__':
    rows = [json.loads(l) for l in open(sys.argv[1], encoding='utf-8')]
    os.makedirs(sys.argv[2], exist_ok=True)
    for name, recs in (('records-portfolio-manager-emission-factors.jsonl', factor_records(rows)), ('records-portfolio-manager-property-hospital-links.jsonl', link_records(rows))):
        with open(os.path.join(sys.argv[2], name), 'w', encoding='utf-8') as f:
            for r in recs:
                f.write(json.dumps(r, ensure_ascii=False, separators=(', ', ': ')) + '\n')
        print(name, len(recs))
