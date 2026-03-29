export interface AffordabilityInput {
  annual_income: number
  total_assets: number
  monthly_debts: number
  interest_rate?: number       // percentage, default 6.5
  max_ltv?: number             // percentage, default 95
  property_tax_rate?: number   // percentage, default 1.8
  insurance_rate?: number      // percentage, default 0.5
  max_dti?: number             // percentage, default 36
  required_reserves?: number   // months, default 6
}

export interface AffordabilityResult {
  purchasePrice: number
  downPayment: number
  loanAmount: number
  monthlyPayment: number
  principalAndInterest: number
  propertyTax: number
  homeownersInsurance: number
  debtToIncomeRatio: number
  ltvRatio: number
  reservedAssets: number
  interestRate: number
}

function calculateMonthlyPayment(loanAmount: number, interestRate: number): number {
  const loanTerm = 30 * 12 // 30-year mortgage in months
  const monthlyRate = interestRate / 12
  return (loanAmount * monthlyRate * Math.pow(1 + monthlyRate, loanTerm)) /
    (Math.pow(1 + monthlyRate, loanTerm) - 1)
}

export function calculateAffordability(input: AffordabilityInput): AffordabilityResult {
  const income = input.annual_income
  const totalAssets = input.total_assets
  const debts = input.monthly_debts

  const maxLTVRatio = (input.max_ltv ?? 95) / 100
  const propertyTaxRateDecimal = (input.property_tax_rate ?? 1.8) / 100
  const insuranceRateDecimal = (input.insurance_rate ?? 0.5) / 100
  const maxDTIRatio = (input.max_dti ?? 36) / 100
  const interestRateDecimal = (input.interest_rate ?? 6.5) / 100
  const reserveMonths = input.required_reserves ?? 6

  const monthlyIncome = income / 12
  const maxMonthlyPaymentDTI = (maxDTIRatio * monthlyIncome) - debts

  const calculateMonthlyPaymentForPrice = (price: number): number => {
    const loanAmount = price * maxLTVRatio
    const principalAndInterest = calculateMonthlyPayment(loanAmount, interestRateDecimal)
    const propertyTax = (price * propertyTaxRateDecimal) / 12
    const homeownersInsurance = (price * insuranceRateDecimal) / 12
    return principalAndInterest + propertyTax + homeownersInsurance
  }

  // Binary search for max purchase price satisfying DTI, LTV, and asset constraints
  let low = 0
  let high = 10_000_000
  let purchasePrice = 0

  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    const monthlyPayment = calculateMonthlyPaymentForPrice(mid)
    const reservedAssets = monthlyPayment * reserveMonths
    const availableDownPayment = Math.max(totalAssets - reservedAssets, 0)
    const requiredDownPayment = mid * (1 - maxLTVRatio)

    if (monthlyPayment <= maxMonthlyPaymentDTI && availableDownPayment >= requiredDownPayment) {
      purchasePrice = mid
      low = mid
    } else {
      high = mid
    }
  }

  const monthlyPayment = calculateMonthlyPaymentForPrice(purchasePrice)
  const reservedAssets = monthlyPayment * reserveMonths
  const availableDownPayment = Math.min(
    purchasePrice * (1 - maxLTVRatio),
    Math.max(totalAssets - reservedAssets, 0)
  )
  const loanAmount = purchasePrice - availableDownPayment
  const principalAndInterest = calculateMonthlyPayment(loanAmount, interestRateDecimal)
  const propertyTax = (purchasePrice * propertyTaxRateDecimal) / 12
  const homeownersInsurance = (purchasePrice * insuranceRateDecimal) / 12
  const totalMonthlyPayment = principalAndInterest + propertyTax + homeownersInsurance
  const debtToIncomeRatio = (debts + totalMonthlyPayment) / monthlyIncome
  const ltvRatio = purchasePrice > 0 ? loanAmount / purchasePrice : 0

  return {
    purchasePrice,
    downPayment: availableDownPayment,
    loanAmount,
    monthlyPayment: totalMonthlyPayment,
    principalAndInterest,
    propertyTax,
    homeownersInsurance,
    debtToIncomeRatio,
    ltvRatio,
    reservedAssets,
    interestRate: interestRateDecimal,
  }
}

export function formatResult(result: AffordabilityResult): string {
  const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 })
  const pct = (n: number) => (n * 100).toFixed(1) + '%'

  return [
    `Maximum Affordable Purchase Price: $${fmt(result.purchasePrice)}`,
    ``,
    `Down Payment: $${fmt(result.downPayment)}`,
    `Loan Amount: $${fmt(result.loanAmount)}`,
    ``,
    `Monthly Payment Breakdown:`,
    `  Principal & Interest: $${fmt(result.principalAndInterest)}`,
    `  Property Tax: $${fmt(result.propertyTax)}`,
    `  Homeowners Insurance: $${fmt(result.homeownersInsurance)}`,
    `  Total Monthly Payment: $${fmt(result.monthlyPayment)}`,
    ``,
    `Key Ratios:`,
    `  Debt-to-Income Ratio: ${pct(result.debtToIncomeRatio)}`,
    `  Loan-to-Value Ratio: ${pct(result.ltvRatio)}`,
    ``,
    `Reserved Assets: $${fmt(result.reservedAssets)}`,
    `Interest Rate: ${pct(result.interestRate)}`,
  ].join('\n')
}
