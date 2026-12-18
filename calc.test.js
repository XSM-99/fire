'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const match = html.match(/<script id="overtime-calc-engine">([\s\S]*?)<\/script>/);
assert.ok(match, 'inline overtime-calc-engine script should exist in index.html');
const sandbox = { module: { exports: {} }, exports: {} };
vm.runInNewContext(match[1], sandbox);
const { cloneDefaults, mergeState, calculate } = sandbox.module.exports;

// 1. Verify defaults (all leave inputs start at 0; overview & reference match original sheet)
{
  const state = cloneDefaults();
  const res = calculate(state);

  assert.strictEqual(res.civilBaseHours, 112, 'D2 should be 112');
  assert.strictEqual(res.fireWorkHours, 280, 'D3 should be 280');
  assert.strictEqual(res.totalOvertimeHours, 168, 'B5 should be 168');
  assert.strictEqual(res.claimableHours, 65, 'B7 should be 65');
  assert.strictEqual(res.unclaimedHours, 103, 'B9 should be 103');

  assert.strictEqual(res.extraDaysRef, 1, 'reference extra leave defaults to 1 when plan.extraDays is 0');
  assert.strictEqual(res.refNoExtraExact, 12.875, 'B11 should be 12.875');
  assert.strictEqual(res.refNoExtraDays, 12, 'D11 should be 12');
  assert.strictEqual(res.refWithExtraExact, 10.375, 'B12 should be 10.375');
  assert.strictEqual(res.refWithExtraDays, 11.375, 'D12 should be 11.375');
  assert.ok(Math.abs(res.refAnnualExact - 103 / 12) < 1e-12, 'B13 should be 8.5833...');
  assert.strictEqual(res.refAnnualDays, 8, 'D13 should be 8');

  assert.strictEqual(res.plan.remainingHours, 103);
  assert.strictEqual(res.plan.lossAmount, 0);
  assert.strictEqual(res.plan.compBankUsed, 0);
}

// 2. Verify original Sheet Plan A (無加休: comp=3 -> B23=79, B24=0, D25=36)
{
  const state = cloneDefaults();
  state.plan.comp = 3;
  const res = calculate(state);
  assert.strictEqual(res.plan.remainingHours, 79, 'B23 should be 79');
  assert.strictEqual(res.plan.lossAmount, 0, 'B24 should be 0');
  assert.strictEqual(res.plan.compBankUsed, 36, 'D25 should be 36');
}

// 3. Verify original Sheet Plan B (有加休: extraDays=1, annual=6, overnight20=1 -> B34=3, B35=0, D36=0)
{
  const state = cloneDefaults();
  state.plan.extraDays = 1;
  state.plan.annual = 6;
  state.plan.overnight20 = 1;
  const res = calculate(state);
  assert.strictEqual(res.plan.remainingHours, 3, 'B34 should be 3');
  assert.strictEqual(res.plan.lossAmount, 0, 'B35 should be 0');
  assert.strictEqual(res.plan.compBankUsed, 0, 'D36 should be 0');
}

// 4. Verify negative remaining hours triggers monetary loss (D5 * remainingHours)
{
  const state = cloneDefaults();
  state.plan.extraDays = 1;
  state.plan.annual = 7;
  state.plan.overnight20 = 1;
  const res = calculate(state);
  assert.strictEqual(res.plan.remainingHours, -9);
  assert.strictEqual(res.plan.lossAmount, -9 * 295);
}

// 5. Verify modifying rule coefficients & zero hourlyRate safety
{
  const state = cloneDefaults();
  state.rules.overtimeCap = 20000;
  state.basic.hourlyRate = 250;
  assert.strictEqual(calculate(state).claimableHours, 80);

  state.basic.hourlyRate = 0;
  const zeroRes = calculate(state);
  assert.strictEqual(zeroRes.claimableHours, 0);
  assert.strictEqual(Number.isFinite(zeroRes.unclaimedHours), true);
  assert.strictEqual(zeroRes.plan.lossAmount, 0);
}

// 6. Verify mergeState safely handles partial or invalid saved data
{
  const merged = mergeState({
    basic: { hourlyRate: 310, civilDays: 'bad' },
    plan: { extraDays: 2, comp: 5, annual: -2 },
  });
  assert.strictEqual(merged.basic.hourlyRate, 310);
  assert.strictEqual(merged.basic.civilDays, 14);
  assert.strictEqual(merged.plan.extraDays, 2);
  assert.strictEqual(merged.plan.comp, 5);
  assert.strictEqual(merged.plan.annual, 0);
  assert.strictEqual(merged.rules.overtimeCap, 19000);
}

// 7. Verify compBankTotal, compBankRemaining, and rolloverCompBankTotal
{
  const state = cloneDefaults();
  state.rules.compBankTotal = 48;
  state.plan.comp = 3; // 3 * 12 = 36h used -> 12h remaining; overtime remaining = 103 - 24 = 79h
  const res = calculate(state);
  assert.strictEqual(res.plan.compBankTotal, 48);
  assert.strictEqual(res.plan.compBankUsed, 36);
  assert.strictEqual(res.plan.compBankRemaining, 12);
  assert.strictEqual(res.plan.rolloverCompBankTotal, 12 + 79, 'rollover adds positive remaining overtime');

  // Negative remaining overtime counts as 0 (does not deduct from comp hours)
  state.plan.annual = 10; // remainingHours becomes 79 - 120 = -41
  const overRes = calculate(state);
  assert.strictEqual(overRes.plan.remainingHours, -41);
  assert.strictEqual(overRes.plan.rolloverCompBankTotal, 12, 'negative overtime treated as 0');

  // Insufficient comp balance clamps rollover floor at 0
  state.plan.comp = 5; // 60h used -> -12h remaining, negative overtime -> 0
  assert.strictEqual(calculate(state).plan.compBankRemaining, -12);
  assert.strictEqual(calculate(state).plan.rolloverCompBankTotal, 0);
}

// 8. Verify dynamic customItems array calculation & mergeState restoration
{
  const state = cloneDefaults();
  state.plan.customItems = [
    { id: 'c-1', label: '病假', deduct: 6, days: 2 },   // 12h
    { id: 'c-2', label: '婚假', deduct: 10, days: 1 },  // 10h
  ];
  const res = calculate(state);
  assert.strictEqual(res.plan.customItemsHours['c-1'], 12);
  assert.strictEqual(res.plan.customItemsHours['c-2'], 10);
  assert.strictEqual(res.plan.remainingHours, 103 - 22);

  const merged = mergeState({
    plan: {
      customItems: [
        { id: 'c-1', label: '  婚假  ', deduct: 10, days: 1 },
        { id: 'c-bad', label: '   ', deduct: 8, days: 1 }, // blank label filtered out
      ],
    },
  });
  assert.strictEqual(merged.plan.customItems.length, 1);
  assert.strictEqual(merged.plan.customItems[0].label, '婚假');
  assert.strictEqual(merged.plan.customItems[0].deduct, 10);
  assert.strictEqual(merged.plan.customItems[0].days, 1);
}

console.log('All overtime calculator assertions passed.');
