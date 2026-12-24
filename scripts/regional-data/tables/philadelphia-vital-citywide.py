#!/usr/bin/env python3
"""Build philadelphia-vital-citywide.csv.gz from the City of Philadelphia citywide vital statistics layers.

Usage: philadelphia-vital-citywide.py RAW_DIR [OUT_FILE]
RAW_DIR holds Vital_Mortality_Cty.json, Vital_Natality_Cty.json, Vital_Population_Cty.json and
Vital_Social_Determinants_Cty.json as saved from the City's ArcGIS FeatureServer layers
(https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services/<name>/FeatureServer/0): {"features":[{"attributes":{...}}]}.
Rows keep the City's values. quality_flag 'suppressed' -> status suppressed (value empty); 'unreliable' -> other mark;
-99999 without a flag -> status missing. estimate_type Preliminary/Final is kept in `other`.
"""
import csv, gzip, io, json, re, sys, os

COLUMNS = ['geo_type', 'geo_code', 'geo_name', 'county_fips', 'measure', 'measure_label', 'unit', 'topic', 'period', 'sex', 'race',
           'age', 'other', 'value', 'low', 'high', 'status']
DEATH_RATE = 'deaths per 100,000 people (age-adjusted)'
# metric name -> (plain label, unit). Definitions follow the City's Vital Statistics Technical Notes (10.17.24).
METRICS = {
    'count_of_deaths': ('Deaths', 'deaths'),
    'percent_of_deaths_out_of_all_cause_deaths': ('Share of all deaths', 'percent of all deaths'),
    'age_adjusted_mortality_rate_per_100k': ('Age-adjusted death rate', DEATH_RATE),
    'crude_years_of_potential_life_lost_to_age_75': ('Years of potential life lost before age 75', 'years of life lost'),
    'age_adjusted_years_of_potential_life_lost_to_age_75_per_100k': ('Years of potential life lost before age 75, age-adjusted rate', 'years of life lost per 100,000 people (age-adjusted)'),
    'life_expectancy': ('Life expectancy', 'years'),
    'life_expectancy_at_birth': ('Life expectancy at birth', 'years'),
    'smoking_attributable_deaths': ('Deaths attributable to smoking (adults 35 and older)', 'deaths'),
    'age_adjusted_smoking_attributable_mortality_rate_per_100k': ('Smoking-attributable death rate (adults 35 and older)', DEATH_RATE),
    'percent_smoking_attributable_deaths_out_of_all_cause_deaths': ('Share of all deaths attributable to smoking', 'percent of all deaths'),
    'percent_smoking_attributable_causes_out_of_smoking_attributable_deaths': ('Share of smoking-attributable deaths from this cause', 'percent of smoking-attributable deaths'),
    'alcohol_attributable_deaths': ('Deaths attributable to alcohol', 'deaths'),
    'age_adjusted_alcohol_attributable_mortality_rate_per_100k': ('Alcohol-attributable death rate', DEATH_RATE),
    'percent_alcohol_attributable_deaths_out_of_all_cause_deaths': ('Share of all deaths attributable to alcohol', 'percent of all deaths'),
    'count_of_fetal_deaths': ('Fetal deaths (20 weeks of pregnancy or later)', 'deaths'),
    'count_of_perinatal_deaths': ('Perinatal deaths', 'deaths'),
    'perinatal_mortality_rate_per_1k_live_births': ('Perinatal death rate', 'deaths per 1,000 live births'),
    'count_of_infant_deaths': ('Infant deaths (under 1 year)', 'deaths'),
    'infant_mortality_rate_per_1k_live_births': ('Infant death rate', 'deaths per 1,000 live births'),
    'count_of_neonatal_deaths': ('Neonatal deaths (within 28 days of birth)', 'deaths'),
    'neonatal_mortality_rate_per_1k_live_births': ('Neonatal death rate', 'deaths per 1,000 live births'),
    'count_of_post_neonatal_deaths': ('Post-neonatal deaths (28 days to under 1 year)', 'deaths'),
    'post_neonatal_mortality_rate_per_1k_live_births': ('Post-neonatal death rate', 'deaths per 1,000 live births'),
    'count_births': ('Live births', 'births'),
    'crude_birth_rate_per_1000': ('Birth rate', 'births per 1,000 residents'),
    'count_teen_births': ('Births to mothers aged 15 to 19', 'births'),
    'teen_births_crude_rate_per_1000': ('Teen birth rate', 'births per 1,000 females aged 15 to 19'),
    'count_late_or_no_prenatal_care': ('Births with late or no prenatal care', 'births'),
    'percent_late_or_no_prenatal_care': ('Share of births with late or no prenatal care', 'percent of births'),
    'count_no_prenatal_care': ('Births with no prenatal care', 'births'),
    'percent_no_prenatal_care': ('Share of births with no prenatal care', 'percent of births'),
    'count_prenatal_care_first_trimester': ('Births with prenatal care starting in the first trimester', 'births'),
    'percent_prenatal_care_first_trimester': ('Share of births with prenatal care starting in the first trimester', 'percent of births'),
    'count_prenatal_care_second_trimester': ('Births with prenatal care starting in the second trimester', 'births'),
    'percent_prenatal_care_second_trimester': ('Share of births with prenatal care starting in the second trimester', 'percent of births'),
    'count_prenatal_care_third_trimester': ('Births with prenatal care starting in the third trimester', 'births'),
    'percent_prenatal_care_third_trimester': ('Share of births with prenatal care starting in the third trimester', 'percent of births'),
    'count_low_birthweight_births': ('Low birth weight births (under 2,500 g)', 'births'),
    'percent_low_birthweight_births': ('Share of births at low birth weight', 'percent of births'),
    'count_moderately_low_birthweight_births': ('Moderately low birth weight births', 'births'),
    'percent_moderately_low_birthweight_births': ('Share of births at moderately low birth weight', 'percent of births'),
    'count_very_low_birthweight_births': ('Very low birth weight births', 'births'),
    'percent_very_low_birthweight_births': ('Share of births at very low birth weight', 'percent of births'),
    'count_normal_birthweight_births': ('Normal birth weight births (2,500 g or more)', 'births'),
    'percent_normal_birthweight_births': ('Share of births at normal birth weight', 'percent of births'),
    'count_vaginal': ('Vaginal births', 'births'),
    'percent_vaginal': ('Share of births that were vaginal', 'percent of births'),
    'count_cesarean': ('Cesarean births', 'births'),
    'percent_cesarean': ('Share of births that were cesarean', 'percent of births'),
    'count_preterm_births': ('Preterm births (before 37 weeks)', 'births'),
    'percent_preterm_births': ('Share of births that were preterm', 'percent of births'),
    'count_term_births': ('Term births (37 to 41 weeks)', 'births'),
    'percent_term_births': ('Share of births at term', 'percent of births'),
    'count_post_term_births': ('Post-term births (after 41 weeks)', 'births'),
    'percent_post_term_births': ('Share of births that were post-term', 'percent of births'),
    'count_nicu_admissions': ('Births with a newborn intensive care admission', 'births'),
    'percent_nicu_admissions': ('Share of births with a newborn intensive care admission', 'percent of births'),
    'percent_of_population_in_poverty': ('Population below the poverty line', 'percent of people'),
    'percent_of_adult_population_without_bachelors_degree': ('Adults without a bachelor\'s degree', 'percent of adults'),
    'unemployment_rate_in_population_16_and_older': ('Unemployment rate', 'percent of people aged 16 and older in the labor force'),
    'percent_of_population_age_65_or_older': ('Residents aged 65 or older', 'percent of people'),
    'percent_of_population_without_health_insurance': ('People without health insurance', 'percent of people'),
    'percent_of_population_with_a_disability': ('People with a disability', 'percent of people'),
    'percent_of_population_reporting_no_checkup_in_past_year': ('Adults with no routine checkup in the past year', 'percent of adults'),
    'percent_of_population_identifying_as_nh_white': ('Non-Hispanic White residents', 'percent of people'),
    'percent_of_population_identifying_as_nh_black': ('Non-Hispanic Black residents', 'percent of people'),
    'percent_of_population_identifying_as_nh_asian_pi': ('Non-Hispanic Asian or Pacific Islander residents', 'percent of people'),
    'percent_of_population_identifying_as_nh_multiracial': ('Non-Hispanic multiracial residents', 'percent of people'),
    'percent_of_population_identifying_as_hispanic': ('Hispanic residents', 'percent of people'),
    'population': ('Resident population', 'people'),
}


def label(metric):
    if metric in METRICS:
        return METRICS[metric]
    raise SystemExit('no label and unit for metric ' + metric)


def features(raw, name):
    return [f['attributes'] for f in json.load(open(os.path.join(raw, name + '.json')))['features']]


def num(v):
    return '' if v is None else repr(round(float(v), 8)).rstrip('0').rstrip('.') if isinstance(v, float) else str(v)


def sex(v):
    return '' if v in ('All sexes', 'NA', None) else v


def race(v):
    return '' if v in (None, 'NA') or v.startswith('All races') else v


def age(v):
    return '' if v in ('All ages', 'NA', None) else v


def row_for(a, metric, topic, other_parts, period=None):
    flag, value = a.get('quality_flag') or '', a['metric_value'] if 'metric_value' in a else a['count_']
    status = 'reported'
    if flag == 'suppressed':
        status, value = 'suppressed', None
    elif value is None or value == -99999:
        status, value = 'missing', None
    if flag == 'unreliable':
        other_parts = other_parts + ['unreliable']
    lab, unit = label(metric)
    return {'geo_type': 'county', 'geo_code': '42101', 'geo_name': 'Philadelphia', 'county_fips': '42101', 'measure': metric,
            'measure_label': lab, 'unit': unit, 'topic': topic, 'period': str(period or a['year']), 'sex': sex(a.get('sex')),
            'race': race(a.get('race_ethnicity')), 'age': age(a.get('age_category')), 'other': ' · '.join(p for p in other_parts if p),
            'value': num(value) if value is not None else '', 'low': '', 'high': '', 'status': status}


def build(raw):
    out = []
    for a in features(raw, 'Vital_Mortality_Cty'):
        out.append(row_for(a, a['metric_name'], 'Mortality', [a['leading_cause_death'], a['estimate_type']]))
    for a in features(raw, 'Vital_Natality_Cty'):
        out.append(row_for(a, a['metric_name'], 'Births', [a['estimate_type']]))
    for a in features(raw, 'Vital_Population_Cty'):
        b = dict(a, metric_value=a['count_'], quality_flag='')
        out.append(row_for(b, 'population', 'Population', [a['source']]))
    for a in features(raw, 'Vital_Social_Determinants_Cty'):
        out.append(row_for(dict(a, quality_flag=''), a['metric_name'], 'Social determinants', [a['source']]))
    keys, unique = {}, []
    for r in out:
        k = tuple(r[c] for c in ('measure', 'geo_code', 'period', 'sex', 'race', 'age', 'other'))
        if k in keys:
            # the City repeats some social-determinant rows exactly; anything that differs is an error
            if keys[k] != r:
                raise SystemExit('conflicting duplicate key %r' % (k,))
            continue
        keys[k] = r
        unique.append(r)
    out = unique
    out.sort(key=lambda r: tuple(r[c] for c in ('measure', 'period', 'sex', 'race', 'age', 'other')))
    return out


def write(rows, path):
    buf = io.StringIO(newline='')
    w = csv.DictWriter(buf, COLUMNS, lineterminator='\n')
    w.writeheader()
    w.writerows(rows)
    with open(path, 'wb') as raw_out:
        with gzip.GzipFile(filename='', mode='wb', fileobj=raw_out, mtime=0, compresslevel=9) as gz:
            gz.write(buf.getvalue().encode('utf-8'))


if __name__ == '__main__':
    raw = sys.argv[1]
    dest = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'philadelphia-vital-citywide.csv.gz')
    rows = build(raw)
    write(rows, dest)
    print(len(rows), 'rows ->', dest)
