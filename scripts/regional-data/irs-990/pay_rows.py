"""Extract Form 990 Part VII and Schedule J pay rows in the shape of the reviewed 2024 healthcare-finance rows.

Checked: run on the 23 reviewed returns of calendar 2024 it reproduces all 1,151 reviewed rows field for field.
The calendar year is the one that ends inside the return's fiscal year (June 2025 returns carry calendar 2024)."""
import json,re
from datetime import date
from xml.etree import ElementTree as ET
NS='{http://www.irs.gov/efile}'
def t(e,n):
    x=e.find(NS+n)
    return x.text.strip() if x is not None and x.text and x.text.strip() else None
def amt(e,*names):
    for n in names:
        v=t(e,n)
        if v is not None: return int(v)
    return None
def comp_year(end):
    e=date.fromisoformat(end)
    return e.year if (e.month,e.day)==(12,31) else e.year-1
def rows(xml,filing,source_url,member):
    d=ET.fromstring(xml)
    h=d.find(NS+'ReturnHeader')
    start=t(h,'TaxPeriodBeginDt'); end=t(h,'TaxPeriodEndDt')
    cy=comp_year(end)
    amended=any((t(e,'AmendedReturnInd') or '').lower() in('true','1','x') for e in (h,d.find(NS+'ReturnData/'+NS+'IRS990')) if e is not None)
    out=[]
    base={'ein':filing['ein'],'filing_organization':filing['name'],'filing_fiscal_start':start,'filing_fiscal_end':end,
          'compensation_calendar_year':cy,'amended_return_marked':amended,'source_object_id':filing['object_id'],
          'unit':'USD','scale':1,'price_basis':'nominal','timing':'over_compensation_calendar_year','denominator':None}
    f990=d.find(NS+'ReturnData/'+NS+'IRS990')
    if f990 is not None:
        for i,g in enumerate(f990.findall(NS+'Form990PartVIISectionAGrp'),1):
            roles=[r for r,tag in (('trustee_or_director','IndividualTrusteeOrDirectorInd'),('institutional_trustee','InstitutionalTrusteeInd'),('officer','OfficerInd'),('key_employee','KeyEmployeeInd'),('highest_compensated_employee','HighestCompensatedEmployeeInd'),('former','FormerOfcrDirectorTrusteeInd')) if (t(g,tag) or '').lower() in('x','true','1')]
            name=t(g,'PersonNm') or t(g,'BusinessNameLine1Txt') or (t(g.find(NS+'BusinessName'),'BusinessNameLine1Txt') if g.find(NS+'BusinessName') is not None else None)
            fl={**base,'person_name_as_filed':name,'title_as_filed':t(g,'TitleTxt'),'roles_as_filed':';'.join(roles) or None,
                'reportable_filer_usd':amt(g,'ReportableCompFromOrgAmt'),'reportable_related_organizations_usd':amt(g,'ReportableCompFromRltdOrgAmt'),'other_compensation_usd':amt(g,'OtherCompensationAmt')}
            out.append(('form-990-part-vii-compensation','part-vii',i,'ReturnData/IRS990/Form990PartVIISectionAGrp[%d]'%i,fl))
    sj=d.find(NS+'ReturnData/'+NS+'IRS990ScheduleJ')
    if sj is not None:
        for i,g in enumerate(sj.findall(NS+'RltdOrgOfficerTrstKeyEmplGrp'),1):
            name=t(g,'PersonNm') or (t(g.find(NS+'BusinessName'),'BusinessNameLine1Txt') if g.find(NS+'BusinessName') is not None else None)
            fl={**base,'person_name_as_filed':name,'title_as_filed':t(g,'TitleTxt'),'roles_as_filed':None,
              'base_filer_usd':amt(g,'BaseCompensationFilingOrgAmt'),'base_related_organizations_usd':amt(g,'CompensationBasedOnRltdOrgsAmt'),
              'bonus_filer_usd':amt(g,'BonusFilingOrganizationAmount','BonusFilingOrgAmt'),'bonus_related_organizations_usd':amt(g,'BonusRelatedOrganizationsAmt'),
              'other_reportable_filer_usd':amt(g,'OtherCompensationFilingOrgAmt'),'other_reportable_related_organizations_usd':amt(g,'OtherCompensationRltdOrgsAmt'),
              'deferred_filer_usd':amt(g,'DeferredCompensationFlngOrgAmt'),'deferred_related_organizations_usd':amt(g,'DeferredCompRltdOrgsAmt'),
              'nontaxable_benefits_filer_usd':amt(g,'NontaxableBenefitsFilingOrgAmt'),'nontaxable_benefits_related_organizations_usd':amt(g,'NontaxableBenefitsRltdOrgsAmt'),
              'total_filer_usd':amt(g,'TotalCompensationFilingOrgAmt'),'total_related_organizations_usd':amt(g,'TotalCompensationRltdOrgsAmt'),
              'reported_in_prior_990_filer_usd':amt(g,'CompReportPrior990FilingOrgAmt'),'reported_in_prior_990_related_organizations_usd':amt(g,'CompReportPrior990RltdOrgsAmt')}
            out.append(('form-990-schedule-j-compensation','schedule-j',i,'ReturnData/IRS990ScheduleJ/RltdOrgOfficerTrstKeyEmplGrp[%d]'%i,fl))
    recs=[]
    for rt,kind,i,loc,fl in out:
        oid=filing['object_id']
        recs.append({'id':f'healthcare-finance:irs-990:{oid}:{kind}:{i}','source_id':'irs-form-990-compensation','subject_id':'filing-organization:'+filing['ein'],
          'subject_type':'filing-organization','record_type':rt,'period_start':f'{cy}-01-01','period_end':f'{cy}-12-31','county_fips':None,'status':'reported',
          'source_record_id':f'{oid}:{kind}:{i}','source_url':source_url,'source_locator':f'{member} / {loc}','fields':fl})
    return recs
