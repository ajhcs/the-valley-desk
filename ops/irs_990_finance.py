"""Financial fields on the two filed forms, with their source XML paths."""
from collections import Counter
from decimal import Decimal
import hashlib
import re

import irs_990

ROOTS = {'IRS990': 'Form 990', 'IRS990ScheduleH': 'Schedule H'}
FINANCIAL_AMOUNT = re.compile(r'(?:Amt|Amount|Amnt)(?:BOY|EOY|CY|PY)?$')
FINANCIAL_RATE = re.compile(r'(?:Pct|Percent|Percentage)$')
NUMERIC = re.compile(r'-?\d+(?:\.\d+)?')
LEGACY_AMOUNTS = set("""
AllOtherContributions BOY BenefitsPaidToMembersCY BenefitsPaidToMembersPriorYear Compensation
ContributionsGrantsCurrentYear ContributionsGrantsPriorYear EOY Expense Fundraising
GovernmentGrants Grants GrantsAndSimilarAmntsCY GrantsAndSimilarAmntsPriorYear GrossReceipts
InvestmentIncomeCurrentYear InvestmentIncomePriorYear LandBldgEquipmentAccumDeprec
LandBuildingsEquipmentBasis ManagementAndGeneral NetAssetsOrFundBalancesBOY
NetAssetsOrFundBalancesEOY NetUnrelatedBusinessTxblIncome OtherCompensation OtherExpensePriorYear
OtherExpensesCurrentYear OtherRevenueCurrentYear OtherRevenuePriorYear ProgramServiceRevenueCY
ProgramServiceRevenuePriorYear ProgramServices Real RelatedOrExemptFunctionIncome
RelatedOrganizations ReportableCompFromOrganization ReportableCompFromRelatedOrgs Revenue
RevenuesLessExpensesCY RevenuesLessExpensesPriorYear SalariesEtcCurrentYear SalariesEtcPriorYear
Securities Total TotalAssetsBOY TotalAssetsEOY TotalContributions TotalExpensesCurrentYear
TotalExpensesPriorYear TotalFundrsngExpCurrentYear TotalGrossUBI TotalLiabilitiesBOY
TotalLiabilitiesEOY TotalOtherCompensation TotalOtherRevenue TotalProfFundrsngExpCY
TotalProfFundrsngExpPriorYear TotalProgramServiceExpense TotalProgramServiceRevenue
TotalReportableCompFrmRltdOrgs TotalReportableCompFromOrg TotalRevenueColumn TotalRevenueCurrentYear
TotalRevenuePriorYear UnrelatedBusinessRevenue ReconcilationOtherChanges ReconcilationRevenueExpenses
TotalOfOtherProgramServiceExp TotalOfOtherProgramServiceGrnt TotalOfOtherProgramServiceRev
CostOfCareReimbursedByMedicare DirectOffsettingRevenue MedicareSurplusOrShortfall
NetCommunityBenefitExpense TotalCommunityBenefitExpense NetCommunityBuildingExpense
TotalCommunityBuildingExpense GrossRevenue GrossIncome NetIncome NetRevenue NetGainOrLoss
NetIncomeOrLoss GrossSales CostOfGoodsSold GrossProfit GrossRents RentalExpenses RentalIncome
InvestmentIncome NetRentalIncome TotalGrossReceipts NetSales GainsLessLosses GrossAmount
AmountAttributableTo AmountReimbursedByMedicare TotalFunctionalExpenses
CntrbtnsRprtdFundraisingEvents FederatedCampaigns FundraisingDirectExpenses FundraisingEvents
GrossIncomeFundraisingEvents GrossSalesOfInventory MembershipDues NoncashContributions
ReconciliationUnrealizedInvest
""".split())
LEGACY_AMOUNT_PATHS = {
    'IRS990/GainOrLoss/Other', 'IRS990/GrossAmountSalesAssets/Other',
    'IRS990/LessCostOthBasisSalesExpenses/Other', 'IRS990/RentalIncomeOrLoss/Personal',
}
LEGACY_RATES = {'PercentOfTotalExpense', 'OfficersEtcProfitOrOwnership', 'PcentPovertyLevel', 'PcentFPL'}
FINANCIAL_CONTEXT_COUNTS = {
    'ActivitiesOrProgramsCnt', 'PersonsServedCnt', 'NumberOfActivitiesOrPrograms', 'PersonsServed',
}
# These are the same reported lines across structural revisions, including the public pilot IDs.
LEGACY_FORM = {
    'total-revenue': 'TotalRevenueCurrentYear', 'total-expenses': 'TotalExpensesCurrentYear',
    'total-assets': 'TotalAssetsEOY', 'total-liabilities': 'TotalLiabilitiesEOY',
}
LEGACY_H_GROUPS = {
    'financial-assistance': 'CharityCareAtCost', 'unreimbursed-medicaid': 'UnreimbursedMedicaid',
    'financial-assistance-and-means-tested-programs': 'TotalCharityCare',
    'community-health-improvement': 'CommunityHealthServices',
    'health-professions-education': 'HealthProfessionsEducation',
    'subsidized-health-services': 'SubsidizedHealthServices',
    'research': 'Research', 'cash-and-in-kind-contributions': 'CashAndInKindContributions',
    'other-benefits': 'TotalOtherBenefits', 'total-community-benefits': 'TotalCommunityBenefits',
}
H_NET = ('NetCommunityBenefitExpense', 'NetCommunityBenefitExpnsAmt')
SAFE_PATH = re.compile(r'[A-Za-z][A-Za-z0-9]*(?:\[\d+\])?(?:/[A-Za-z][A-Za-z0-9]*(?:\[\d+\])?)*')


def stable_paths():
    result = {}
    for code, modern in irs_990.FORM_FIELDS.items():
        for tag in {modern, LEGACY_FORM[code]}:
            result[f'IRS990/{tag}'] = code
    for code, modern in irs_990.SCHEDULE_FIELDS.items():
        for group in {modern, LEGACY_H_GROUPS[code]}:
            for leaf in H_NET:
                result[f'IRS990ScheduleH/{group}/{leaf}'] = code
    return result


CROSSWALK = stable_paths()


def name(tag):
    return tag.rsplit('}', 1)[-1]


def leaves(element, path, repeats, ordinal=None):
    """Only element paths and numbers leave this traversal. Repeated groups retain their source position."""
    tag = name(element.tag)
    path = (*path, tag + (f'[{ordinal}]' if ordinal is not None else ''))
    children = list(element)
    if not children:
        yield '/'.join(path), tag, (element.text or '').strip()
        return
    counts = Counter(name(child.tag) for child in children)
    positions = Counter()
    for child in children:
        child_name = name(child.tag)
        positions[child_name] += 1
        key = (re.sub(r'\[\d+\]', '', '/'.join(path)), child_name)
        yield from leaves(child, path, repeats, positions[child_name] if counts[child_name] > 1 or key in repeats else None)


def repeated_groups(root, path=()):
    path = (*path, name(root.tag))
    tags = Counter(name(child.tag) for child in root)
    for tag, count in tags.items():
        if count > 1:
            yield ('/'.join(path), tag)
    for child in root:
        yield from repeated_groups(child, path)


def unit_for(path, leaf, text):
    if not NUMERIC.fullmatch(text):
        return None
    if FINANCIAL_AMOUNT.search(leaf) or leaf in LEGACY_AMOUNTS or path in LEGACY_AMOUNT_PATHS:
        return 'USD' if '.' not in text else None
    if FINANCIAL_RATE.search(leaf) or leaf in LEGACY_RATES:
        return 'ratio'
    if path.startswith('IRS990ScheduleH/') and leaf in FINANCIAL_CONTEXT_COUNTS:
        return 'count' if '.' not in text else None
    return None


def words(tag):
    tag = re.sub(r'(?:Type|Group|Grp|Typ)$', '', tag)
    tag = re.sub(r'([A-Z])([A-Z][a-z])|([a-z0-9])([A-Z])', lambda m: (m[1] + ' ' + m[2]) if m[1] else (m[3] + ' ' + m[4]), tag)
    return re.sub(r'\b(Amt|Expns|Rvn|Rcpts|Pct|BOY|EOY|CY|PY)\b',
                  lambda m: {'Amt': 'amount', 'Expns': 'expense', 'Rvn': 'revenue', 'Rcpts': 'receipts',
                             'Pct': 'percent', 'BOY': 'beginning of year', 'EOY': 'end of year',
                             'CY': 'current year', 'PY': 'prior year'}[m[0]], tag)


def measure(path, unit, known_columns):
    if path in CROSSWALK:
        code = CROSSWALK[path]
        return code, {k: known_columns[code][k] for k in ('label', 'unit', 'topic')}
    form, *tags = path.split('/')
    digest = hashlib.sha256(path.encode()).hexdigest()[:16]
    topic = 'Hospital community benefits' if form == 'IRS990ScheduleH' else 'Nonprofit finances'
    return ('h-' if form == 'IRS990ScheduleH' else '990-') + digest, {
        'label': ROOTS[form] + ' · ' + ' / '.join(words(tag) for tag in tags),
        'unit': unit, 'topic': topic,
    }


def extract_amounts(sections, repetition, known_columns):
    values = {}
    measures = {}
    for section in sections:
        for path, leaf, text in leaves(section, (), repetition):
            unit = unit_for(path, leaf, text)
            if unit is None:
                continue
            if not SAFE_PATH.fullmatch(path):
                raise ValueError(f'Invalid XML field path {path}')
            value = Decimal(text)
            if abs(value) > 9_007_199_254_740_991:
                raise ValueError(f'Value exceeds exact numeric range for {path}')
            code, details = measure(path, unit, known_columns)
            if code in values:
                raise ValueError(f'Two amounts mapped to {code} in one return')
            values[code] = int(value) if value == value.to_integral_value() else float(value)
            measures[code] = {**details, 'paths': [path]}
    return values, measures
