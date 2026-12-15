(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OvertimeCalc = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_STATE = {
    basic: {
      civilDays: 14,       // B2: 公務人員當月上班天數
      fireDays: 14,        // B3: 消防人員當月上班天數
      hourlyRate: 295,     // D5: 消防人員時薪
    },
    rules: {
      civilHoursPerDay: 8,   // D2 係數: 公務人員每日工時
      fireHoursPerDay: 20,   // D3 係數: 消防人員每日工時
      overtimeCap: 19000,    // B7 分子: 超勤津貼報支上限 (元)
      compDeduct: 8,         // 補休扣超勤時數
      annualDeduct: 12,      // 休假扣超勤時數
      overnight18Deduct: 10, // 外宿(18:00)扣超勤時數
      overnight20Deduct: 8,  // 外宿(20:00)扣超勤時數
      overnight22Deduct: 6,  // 外宿(22:00)扣超勤時數
      overnight24Deduct: 4,  // 外宿(24:00)扣超勤時數
      officialDeduct: 12,    // 公事假扣超勤時數
      compBankConsume: 12,   // D25/D36 係數: 補休每日消耗補休帳戶時數
    },
    plan: {
      extraDays: 0,   // 加休天數 (每 1 天扣消防每日上班時數)
      comp: 0,        // 補休天數
      annual: 0,      // 休假天數
      overnight18: 0, // 外宿(晚上 6 點)
      overnight20: 0, // 外宿(晚上 8 點)
      overnight22: 0, // 外宿(晚上 10 點)
      overnight24: 0, // 外宿(晚上 12 點)
      official: 0,    // 公事假天數
    },
  };

  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function roundUp(x) {
    if (!Number.isFinite(x) || x === 0) return 0;
    return x > 0 ? Math.ceil(x - 1e-12) : Math.floor(x + 1e-12);
  }

  function roundDown(x) {
    if (!Number.isFinite(x) || x === 0) return 0;
    return Math.trunc(x);
  }

  function safeDiv(a, b) {
    return b === 0 ? 0 : a / b;
  }

  function calcPlan(unclaimedHours, hourlyRate, rules, plan) {
    const extraHours = num(plan.extraDays) * num(rules.fireHoursPerDay);
    const items = {
      comp: num(plan.comp) * num(rules.compDeduct),
      annual: num(plan.annual) * num(rules.annualDeduct),
      overnight18: num(plan.overnight18) * num(rules.overnight18Deduct),
      overnight20: num(plan.overnight20) * num(rules.overnight20Deduct),
      overnight22: num(plan.overnight22) * num(rules.overnight22Deduct),
      overnight24: num(plan.overnight24) * num(rules.overnight24Deduct),
      official: num(plan.official) * num(rules.officialDeduct),
    };
    const leaveDeductHours =
      items.comp +
      items.annual +
      items.overnight18 +
      items.overnight20 +
      items.overnight22 +
      items.overnight24 +
      items.official;

    const remainingHours = unclaimedHours - extraHours - leaveDeductHours;
    const rawLoss = hourlyRate * remainingHours;
    const lossAmount = rawLoss >= 0 ? 0 : rawLoss;
    const compBankUsed = num(plan.comp) * num(rules.compBankConsume);

    return {
      extraHours,
      items,
      leaveDeductHours,
      remainingHours,
      lossAmount,
      compBankUsed,
    };
  }

  function calculate(state) {
    const b = state.basic;
    const r = state.rules;

    const civilBaseHours = num(b.civilDays) * num(r.civilHoursPerDay);   // D2
    const fireWorkHours = num(b.fireDays) * num(r.fireHoursPerDay);      // D3
    const totalOvertimeHours = fireWorkHours - civilBaseHours;           // B5
    const hourlyRate = num(b.hourlyRate);                                // D5
    const claimableHours =
      hourlyRate > 0 && num(r.overtimeCap) > 0
        ? roundUp(num(r.overtimeCap) / hourlyRate)
        : 0;                                                             // B7
    const unclaimedHours = totalOvertimeHours - claimableHours;          // B9

    // Reference max leave days (Rows 11-13)
    const refNoExtraExact = safeDiv(unclaimedHours, num(r.compDeduct));  // B11
    const refNoExtraDays = roundDown(refNoExtraExact);                   // D11

    // When extraDays is 0, keep 1-day extra leave as the reference baseline (matches D12)
    const extraDaysInput = num(state.plan.extraDays);
    const extraDaysRef = extraDaysInput > 0 ? extraDaysInput : 1;
    const extraHoursRef = extraDaysRef * num(r.fireHoursPerDay);
    const refWithExtraExact = safeDiv(
      unclaimedHours - extraHoursRef,
      num(r.compDeduct)
    );                                                                   // B12
    const refWithExtraDays = refWithExtraExact + extraDaysRef;           // D12

    const refAnnualExact = safeDiv(unclaimedHours, num(r.annualDeduct)); // B13
    const refAnnualDays = roundDown(refAnnualExact);                     // D13

    const plan = calcPlan(unclaimedHours, hourlyRate, r, state.plan);

    return {
      civilBaseHours,
      fireWorkHours,
      totalOvertimeHours,
      claimableHours,
      unclaimedHours,
      extraDaysRef,
      refNoExtraExact,
      refNoExtraDays,
      refWithExtraExact,
      refWithExtraDays,
      refAnnualExact,
      refAnnualDays,
      plan,
    };
  }

  function cloneDefaults() {
    return JSON.parse(JSON.stringify(DEFAULT_STATE));
  }

  function mergeState(saved) {
    const base = cloneDefaults();
    if (!saved || typeof saved !== 'object') return base;
    ['basic', 'rules', 'plan'].forEach(function (group) {
      if (saved[group] && typeof saved[group] === 'object') {
        Object.keys(base[group]).forEach(function (key) {
          if (Object.prototype.hasOwnProperty.call(saved[group], key)) {
            const parsed = Number(saved[group][key]);
            if (Number.isFinite(parsed) && parsed >= 0) {
              base[group][key] = parsed;
            }
          }
        });
      }
    });
    return base;
  }

  return {
    DEFAULT_STATE,
    cloneDefaults,
    mergeState,
    calculate,
  };
});
