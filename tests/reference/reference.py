#!/usr/bin/env python3
"""Brute-force reference solver for "what is the most expensive home this buyer can buy?"

This file exists to check another engine, so it deliberately knows NO closed-form
answer. It never solves for a price algebraically. It only knows how to price one
concrete purchase (price, loan) and check the rules, and it finds the best purchase by
dense search, twice, along two different axes:

  method "ltv"   sweep loan-to-value densely (every tier edge included); for each LTV grow
                 the price until a rule breaks; zoom in around every local maximum.
  method "down"  sweep the down payment in dollars, tier by tier; for each down payment grow
                 the price until a rule breaks; zoom in around every local maximum.

The two must agree. A final certificate then checks that no loan at all works at the answer
plus $1.

The level payment is computed by summing 360 discount factors, not with the annuity formula,
so a mistake in that formula (including the 0% case) cannot hide here.

MODEL (all rates are fractions, all dollars are plain numbers)
  loan      = price - down
  tier      = the band with ltvLo < loan/price <= ltvHi   (exactly 80% is in the 80% band)
  balance   = loan * (1 + tier.financedFeeRate)
  P&I       = balance / sum((1 + annualRate/12)^-i, i = 1..termMonths)
  MI        = loan * tier.miRate / 12
  housing   = P&I + MI + (price*taxRate + taxFixed)/12
              + (insuranceBase + insuranceRate*price)/12 + hoaMonthly
  closing   = closingFixed + closingRate*price + closingLoanRate*loan + mortgageTaxRate*balance
              + loanStep.rate*balance, on all of the balance, once it reaches loanStep.from
  reserves  = reserveMonths * housing
RULES
  frontEnd   housing          <= frontEndLimit * monthlyIncome            (skipped if null)
  backEnd    housing + debts  <= backEndLimit  * monthlyIncome            (skipped if null)
  cash       down + closing + reserves + cashToKeep <= cash
             (with keepCountsAsReserves: down + closing + max(reserves, cashToKeep) <= cash)
  ltvCap     loan/price <= the highest ltvHi
  loanLimit  loan <= loanLimit                                            (skipped if null)
  loanFloor  loan >  loanFloor                                            (skipped if null/0)
  priceCap   price <= priceCap      these costs only hold up to that price (skipped if null)

OUTPUT, per scenario
  feasible, price, down, loan, ltv, tier, monthly{}, cashNeed{}, frontRatio, backRatio
  slack{}      room left under each rule, in that rule's dollars
  tight[]      rules with no room left
  binding[]    rules that raise the price when loosened alone ("tierEdge" = the optimum sits exactly
               on a pricing step such as 80% LTV)
  perDollar{}  price gained per +$1 monthly income, +$1 cash, -$1 monthly debt (by re-solving)
  methods{}    the two sweeps and their difference;  certificate{}  the price + $1 test
  When nothing works: feasible=false and reasons[] names the rules that fail even for a $0 home.

USAGE
  python3 -I reference.py < scenarios.json > results.json
  stdin is one scenario, a list of scenarios, or {"scenarios": [...]}.
  Options: --no-marginals (faster)  --no-certificate (faster)  --selftest

SCENARIO FIELDS (names follow the engine's SolveSpec; everything else is optional)
  monthlyIncome (or annualIncome), monthlyDebts, cash, tiers[]           required
  tiers[] = {ltvLo, ltvHi, annualRate, miRate, financedFeeRate}
  frontEndLimit, backEndLimit, reserveMonths, taxRate, insuranceBase, insuranceRate,
  hoaMonthly, closingFixed, closingRate, termMonths, loanLimit, loanFloor, priceCap
  extras: id, cashToKeep, keepCountsAsReserves, taxFixed (annual $), closingLoanRate, mortgageTaxRate,
          loanStep {from, rate},
          fixedLtv (solve at exactly this LTV), fixedDown (solve at exactly this many dollars)
"""
import json
import math
import sys

NUM = (int, float)
INF = float("inf")


# --------------------------------------------------------------------------- input


class BadScenario(ValueError):
    pass


def _num(d, key, default=None, lo=None, hi=None):
    v = d.get(key, default)
    if v is None:
        if default is None and key not in d:
            raise BadScenario(f"missing {key}")
        return None
    if isinstance(v, bool) or not isinstance(v, NUM) or not math.isfinite(v):
        raise BadScenario(f"{key} must be a finite number, got {v!r}")
    if lo is not None and v < lo:
        raise BadScenario(f"{key} must be >= {lo}, got {v}")
    if hi is not None and v > hi:
        raise BadScenario(f"{key} must be <= {hi}, got {v}")
    return float(v)


def discount_sum(annual_rate, months):
    """sum of (1+i)^-t for t = 1..months, by actually adding the terms."""
    v = 1.0 / (1.0 + annual_rate / 12.0)
    terms, x = [], 1.0
    for _ in range(months):
        x *= v
        terms.append(x)
    return math.fsum(terms)


class Spec:
    def __init__(self, d):
        if "monthlyIncome" in d:
            self.income = _num(d, "monthlyIncome", lo=0)
        elif "annualIncome" in d:
            self.income = _num(d, "annualIncome", lo=0) / 12.0
        else:
            raise BadScenario("missing monthlyIncome")
        self.debts = _num(d, "monthlyDebts", 0.0, lo=0)
        self.cash = _num(d, "cash", lo=0)
        self.keep = _num(d, "cashToKeep", 0.0, lo=0)
        self.keep_counts = bool(d.get("keepCountsAsReserves", False))
        self.front = _num({"x": d.get("frontEndLimit")}, "x", lo=0)
        self.back = _num({"x": d.get("backEndLimit")}, "x", lo=0)
        self.reserve_months = _num(d, "reserveMonths", 0.0, lo=0)
        self.tax_rate = _num(d, "taxRate", 0.0, lo=0)
        self.tax_fixed = _num(d, "taxFixed", 0.0, lo=0)
        self.ins_base = _num(d, "insuranceBase", 0.0, lo=0)
        self.ins_rate = _num(d, "insuranceRate", 0.0, lo=0)
        self.hoa = _num(d, "hoaMonthly", 0.0, lo=0)
        self.close_fixed = _num(d, "closingFixed", 0.0, lo=0)
        self.close_price = _num(d, "closingRate", 0.0, lo=0)
        self.close_loan = _num(d, "closingLoanRate", 0.0, lo=0)
        self.mortgage_tax = _num(d, "mortgageTaxRate", 0.0, lo=0)
        step = d.get("loanStep") or {}
        self.step_from = _num(step, "from", INF, lo=0) if step else INF
        self.step_rate = _num(step, "rate", 0.0, lo=0)
        self.months = int(_num(d, "termMonths", 360, lo=1))
        self.limit = _num({"x": d.get("loanLimit")}, "x", lo=0)
        self.floor = _num({"x": d.get("loanFloor") or 0}, "x", lo=0)
        cap = _num({"x": d.get("priceCap")}, "x", lo=0)
        self.price_cap = INF if cap is None else cap
        self.fixed_ltv = _num({"x": d.get("fixedLtv")}, "x", lo=0, hi=1)
        self.fixed_down = _num({"x": d.get("fixedDown")}, "x", lo=0)
        self.tiers = []
        for t in d.get("tiers") or []:
            lo, hi = _num(t, "ltvLo", 0.0, lo=0), _num(t, "ltvHi", lo=0, hi=1)
            rate = _num(t, "annualRate", lo=0)
            mi, fee = _num(t, "miRate", 0.0, lo=0), _num(t, "financedFeeRate", 0.0, lo=0)
            if hi <= lo:
                raise BadScenario("tier ltvHi must be above ltvLo")
            self.tiers.append((lo, hi, discount_sum(rate, self.months), mi / 12.0, 1.0 + fee))
        if not self.tiers:
            raise BadScenario("missing tiers")
        self.tiers.sort()
        for a, b in zip(self.tiers, self.tiers[1:]):
            if abs(a[1] - b[0]) > 1e-12:
                raise BadScenario("tiers must be contiguous")

    # ------------------------------------------------------- pricing one purchase

    def costs(self, price, loan, tier):
        """Every dollar amount for one concrete purchase. tier may be None when loan == 0."""
        if tier is None:
            pi = mi = balance = 0.0
        else:
            balance = loan * tier[4]
            pi = balance / tier[2]
            mi = loan * tier[3]
        tax = (price * self.tax_rate + self.tax_fixed) / 12.0
        ins = (self.ins_base + price * self.ins_rate) / 12.0
        total = pi + mi + tax + ins + self.hoa
        taxed = self.mortgage_tax + (self.step_rate if balance >= self.step_from else 0.0)
        closing = self.close_fixed + self.close_price * price + self.close_loan * loan + taxed * balance
        return pi, mi, tax, ins, total, closing, self.reserve_months * total

    def slacks(self, price, loan, tier):
        """Room left under each rule, in the rule's own dollars. Negative = broken."""
        _, _, _, _, total, closing, reserves = self.costs(price, loan, tier)
        held = max(reserves, self.keep) if self.keep_counts else reserves + self.keep
        return {
            "frontEnd": INF if self.front is None else self.front * self.income - total,
            "backEnd": INF if self.back is None else self.back * self.income - self.debts - total,
            "cash": self.cash - ((price - loan) + closing + held),
            "loanLimit": INF if self.limit is None else self.limit - loan,
        }

    def ok(self, price, loan, tier):
        """Fast version of `all slacks >= 0` (the floor is checked by the caller)."""
        _, _, _, _, total, closing, reserves = self.costs(price, loan, tier)
        if self.front is not None and total > self.front * self.income:
            return False
        if self.back is not None and total + self.debts > self.back * self.income:
            return False
        if self.limit is not None and loan > self.limit:
            return False
        held = max(reserves, self.keep) if self.keep_counts else reserves + self.keep
        return (price - loan) + closing + held <= self.cash

    def tier_at(self, ltv):
        if ltv <= 0:
            return None
        for t in self.tiers:
            if t[0] < ltv <= t[1]:
                return t
        return False  # above the program's cap


# --------------------------------------------------------------------------- search


def grow(ok, lo, hi_limit=INF):
    """Largest x in [lo, hi_limit] with ok(x), given ok(lo) and that ok only turns off once.
    No search cap: the upper end is found by doubling."""
    step = max(1.0, abs(lo))
    a, b = lo, min(lo + step, hi_limit)
    while ok(b):
        if b >= hi_limit:
            return b
        a, step = b, step * 2
        b = min(b + step, hi_limit)
        if b > 1e15:
            raise BadScenario("price is unbounded: no rule limits this scenario")
    for _ in range(200):
        m = 0.5 * (a + b)
        if m <= a or m >= b:
            break
        if ok(m):
            a = m
        else:
            b = m
    return a


def zoom(f, xs, rounds=14, pts=24):
    """Dense maximisation of f on a sorted grid, then repeated zoom around each local max."""
    ys = [f(x) for x in xs]
    best_y, best_x = -INF, None
    n = len(xs)
    peaks = [
        i
        for i in range(n)
        if ys[i] > -INF
        and (i == 0 or ys[i] >= ys[i - 1])
        and (i == n - 1 or ys[i] >= ys[i + 1])
    ]
    peaks.sort(key=lambda i: -ys[i])
    for i in peaks[:6]:
        lo, hi = xs[max(i - 1, 0)], xs[min(i + 1, n - 1)]
        by, bx = ys[i], xs[i]
        for _ in range(rounds):
            if hi - lo <= 1e-15 * max(1.0, abs(hi)):
                break
            h = (hi - lo) / pts
            for k in range(pts + 1):
                x = lo + h * k
                y = f(x)
                if y > by:
                    by, bx = y, x
            lo, hi = max(lo, bx - h), min(hi, bx + h)
        if by > best_y:
            best_y, best_x = by, bx
    return best_y, best_x


def _linspace(a, b, n):
    return [a + (b - a) * i / n for i in range(n + 1)]


def search_ltv(s, coarse=300):
    """Method "ltv"."""
    if s.floor:
        coarse *= 10  # a minimum loan can leave only a narrow window of workable LTVs
    if not s.ok(0.0, 0.0, None):
        return -INF, 0.0, None

    def price_at(ltv, tier):
        p = grow(lambda x: s.ok(x, ltv * x, tier), 0.0, s.price_cap)
        return -INF if s.floor and ltv * p <= s.floor else p

    if s.fixed_ltv is not None:
        t = s.tier_at(s.fixed_ltv)
        if t is False:
            return -INF, 0.0, None
        p = price_at(s.fixed_ltv, t)
        return p, s.fixed_ltv * max(p, 0), t
    best = (-INF, 0.0, None)
    if not s.floor:
        best = (price_at(0.0, None), 0.0, None)
    for t in s.tiers:
        eps = (t[1] - t[0]) * 1e-13  # the lower edge itself belongs to the tier below
        xs = _linspace(t[0] + eps, t[1], coarse)
        y, x = zoom(lambda v: price_at(v, t), xs)
        if x is not None and y > best[0]:
            best = (y, x * y, t)
    return best


def search_down(s, coarse=300):
    """Method "down"."""
    if s.floor:
        coarse *= 10
    if not s.ok(0.0, 0.0, None):
        return -INF, 0.0, None
    spend = s.cash

    def price_in_tier(down, tier):
        lo_p = down / (1.0 - tier[0]) if tier[0] < 1 else INF
        hi_p = min(down / (1.0 - tier[1]) if tier[1] < 1 else INF, s.price_cap)
        if lo_p > hi_p or not s.ok(lo_p, lo_p - down, tier):
            return -INF
        p = grow(lambda x: s.ok(x, x - down, tier), lo_p, hi_p)
        if s.floor and p - down <= s.floor:
            return -INF
        return p

    best = (-INF, 0.0, None)
    if s.fixed_down is not None:
        for t in s.tiers:
            p = price_in_tier(s.fixed_down, t)
            if p > best[0]:
                best = (p, p - s.fixed_down, t if p > s.fixed_down else None)
        return best
    if not s.floor:
        p = grow(lambda x: s.ok(x, 0.0, None), 0.0, s.price_cap)
        best = (p, 0.0, None)
    for t in s.tiers:
        y, x = zoom(lambda d: price_in_tier(d, t), _linspace(0.0, spend, coarse))
        if x is not None and y > best[0]:
            best = (y, y - x, t)
    return best


def certificate(s, price, extra=1.0):
    """Does any loan at all work at `price + extra`? Returns such a loan, or None.

    For each tier, search for the loan that leaves the most room under the tightest rule. If even
    that loan breaks a rule, every loan does. (Merely sampling loans is not enough: when a price is
    $1 below the true maximum the window of workable loans can be about $1 wide.)"""
    p = price + extra
    if p > s.price_cap:
        return None
    if not s.floor and min(s.slacks(p, 0.0, None).values()) >= 0:
        return 0.0
    for t in s.tiers:
        a, b = max(t[0] * p, s.floor), t[1] * p
        if b <= a:
            continue
        room, loan = zoom(
            lambda x: min(s.slacks(p, x, t).values()), _linspace(a + (b - a) * 1e-12, b, 400)
        )
        if room >= 0:
            return loan
    return None


# --------------------------------------------------------------------------- report


def best_of(d):
    s = Spec(d)
    if s.fixed_ltv is not None:
        r = search_ltv(s)
        return s, r, r, r
    if s.fixed_down is not None:
        r = search_down(s)
        return s, r, r, r
    a, b = search_ltv(s), search_down(s)
    return s, (a if a[0] >= b[0] else b), a, b


def price_only(d):
    return best_of(d)[1][0]


def why_infeasible(s):
    """Which rule fails for a (nearly) free home, i.e. at every price."""
    sl = s.slacks(0.0, 0.0, None)
    bad = [k for k, v in sl.items() if v < 0]
    if bad:
        return bad
    return ["loanFloor"] if s.floor else (["fixedDown"] if s.fixed_down is not None else ["ltvCap"])


def relaxed(d, rule, amount=1.0):
    """The same scenario with exactly one rule loosened by a little."""
    e = json.loads(json.dumps(d))
    income = e["monthlyIncome"] if "monthlyIncome" in e else e["annualIncome"] / 12.0
    if rule == "frontEnd":
        e["frontEndLimit"] += amount / income
    elif rule == "backEnd":
        e["backEndLimit"] += amount / income
    elif rule == "cash":
        e["cash"] += amount
    elif rule == "loanLimit":
        e["loanLimit"] += amount
    elif rule == "ltvCap":  # one basis point more loan-to-value
        top = max(e["tiers"], key=lambda t: t["ltvHi"])
        top["ltvHi"] = min(1.0, top["ltvHi"] + 1e-4)
    elif rule == "tierEdge":  # the current tier's cheaper pricing reaches one basis point further
        ts = sorted(e["tiers"], key=lambda t: t["ltvHi"])
        ts[amount]["ltvHi"] += 1e-4
        ts[amount + 1]["ltvLo"] = ts[amount]["ltvHi"]
        e["tiers"] = ts
    return e


def solve(d, marginals=True, certify=True):
    s, (price, loan, tier), a, b = best_of(d)
    out = {"id": d.get("id"), "feasible": price > -INF}
    if price == -INF:
        out.update(price=None, reasons=why_infeasible(s))
        return out
    pi, mi, tax, ins, total, closing, reserves = s.costs(price, loan, tier)
    sl = s.slacks(price, loan, tier)
    cap = s.tiers[-1][1]
    ltv = loan / price if price > 0 else 0.0
    out.update(
        price=price, down=price - loan, loan=loan, ltv=ltv,
        tier=None if tier is None else [tier[0], tier[1]],
        monthly={"principalAndInterest": pi, "mortgageInsurance": mi, "propertyTax": tax,
                 "homeInsurance": ins, "hoa": s.hoa, "total": total},
        cashNeed={"down": price - loan, "closing": closing, "reserves": reserves},
        frontRatio=total / s.income if s.income else None,
        backRatio=(total + s.debts) / s.income if s.income else None,
        slack={k: (None if v == INF else v) for k, v in sl.items()},
    )
    # "tight":   the rule has no room left.
    # "binding": loosening that one rule by $1 (or the LTV cap / tier edge by 0.01%) raises the price.
    #            Found by re-solving, so it is independent of any shadow-price formula.
    tight = [k for k, v in sl.items() if v <= 1e-6 * max(1.0, total if k.endswith("End") else price)]
    if tier is not None and abs(ltv - tier[1]) < 1e-9:
        tight.append("ltvCap" if abs(tier[1] - cap) < 1e-12 else "tierEdge")
    out["tight"] = tight
    if s.fixed_ltv is None and s.fixed_down is None:
        out["methods"] = {"ltv": a[0], "down": b[0], "difference": abs(a[0] - b[0])}
        if certify:
            hit = certificate(s, price)
            out["certificate"] = {"testedPrice": price + 1.0, "loanThatWorks": hit, "optimal": hit is None}
    if marginals:
        m = {}
        for rule in ("frontEnd", "backEnd", "cash", "loanLimit"):
            if sl[rule] != INF and s.income > 0:
                m[rule] = price_only(relaxed(d, rule)) - price
        out["pricePerDollarOfRoom"] = m
        out["binding"] = [k for k, v in m.items() if v > 1e-6]
        if s.fixed_ltv is None and s.fixed_down is None and tier is not None:
            if cap < 1 and price_only(relaxed(d, "ltvCap")) - price > 1e-6:
                out["binding"].append("ltvCap")
            i = s.tiers.index(tier)
            if i + 1 < len(s.tiers) and price_only(relaxed(d, "tierEdge", i)) - price > 1e-6:
                out["binding"].append("tierEdge")
        if s.income > 0:
            e = json.loads(json.dumps(d))
            if "monthlyIncome" in e:
                e["monthlyIncome"] += 1.0
            else:
                e["annualIncome"] += 12.0
            out["perDollar"] = {"monthlyIncome": price_only(e) - price, "cash": m.get("cash", 0.0)}
            if s.debts >= 1.0:
                e = json.loads(json.dumps(d))
                e["monthlyDebts"] = s.debts - 1.0
                out["perDollar"]["lessMonthlyDebt"] = price_only(e) - price
    return out


def solve_safely(d, **kw):
    try:
        return solve(d, **kw)
    except BadScenario as e:
        return {"id": d.get("id") if isinstance(d, dict) else None, "error": str(e)}


# --------------------------------------------------------------------------- self-test


def selftest():
    """Cases whose answers can be checked with a pocket calculator."""
    t0 = [{"ltvLo": 0, "ltvHi": 0.8, "annualRate": 0.0, "miRate": 0, "financedFeeRate": 0}]
    checks = []

    def eq(name, got, want, tol=1e-3):
        checks.append((name, got, want, abs(got - want) <= tol))

    # 0% loan, 360 payments, nothing else: $1,000/mo carries $360,000; $90,000 cash is exactly 20%.
    base = dict(monthlyIncome=10000, monthlyDebts=0, backEndLimit=0.1, cash=90000, tiers=t0)
    eq("0% loan + 20% down", price_only(base), 450000)
    eq("0% loan, cash-limited at 80% LTV", price_only({**base, "cash": 50000}), 250000)
    eq("all cash, no loan allowed", price_only({**base, "fixedLtv": 0.0}), 90000)
    # 1% tax, no loan: $1,000/mo carries $1.2M of house; with $5M cash the income rule binds.
    eq("cash-rich, income caps the tax bill", price_only({**base, "cash": 5e6, "taxRate": 0.01}), 1200000)
    # Published check value: $100,000 at 6% for 30 years is $599.55 a month.
    eq("P&I per 100k at 6%", 100000 / discount_sum(0.06, 360), 599.55, 0.005)
    # Closing at 3% of price: 0.23 * price = cash.
    eq("closing costs reduce a cash-limited price", price_only({**base, "cash": 46000, "closingRate": 0.03}), 200000)
    # Above the old $10M cap.
    big = {**base, "monthlyIncome": 1e7, "cash": 9e6}
    eq("no search cap", price_only(big), 45e6, 1e-2)
    bad = [c for c in checks if not c[3]]
    for c in checks:
        print(("ok   " if c[3] else "FAIL ") + f"{c[0]}: got {c[1]:.4f}, want {c[2]:.4f}", file=sys.stderr)
    return not bad


def main(argv):
    if "--selftest" in argv:
        sys.exit(0 if selftest() else 1)
    data = json.load(sys.stdin)
    if isinstance(data, dict) and "scenarios" in data:
        data = data["scenarios"]
    single = isinstance(data, dict)
    kw = dict(marginals="--no-marginals" not in argv, certify="--no-certificate" not in argv)
    results = [solve_safely(d, **kw) for d in ([data] if single else data)]
    json.dump(results[0] if single else results, sys.stdout, indent=1, allow_nan=False)
    print()


if __name__ == "__main__":
    main(sys.argv[1:])
