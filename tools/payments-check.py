#!/usr/bin/env python3
"""
Deposit / Withdraw payment system — API checks.

Runs against a local server (see the journey harness for the start command) and
asserts the money rules, not just the happy path:

  • payment methods need a session and only show what is configured for the user
  • a deposit NEVER credits a balance — only an admin approval does, exactly once
  • a withdrawal leaves the wallet immediately and comes back if it is rejected
  • duplicate references / idempotency keys cannot double-credit or double-debit
  • admin endpoints are closed to normal users

Usage:  python3 tools/payments-check.py
"""
import json
import os
import sys
import time
import urllib.request
import urllib.error

API = os.environ.get('API', 'http://127.0.0.1:3901')
DB_PATH = os.path.join(os.path.dirname(__file__), '..', 'data', 'boostpay_db.json')
ADMIN = {'email': os.environ.get('ADMIN_EMAIL', 'admin@boostpay.local'), 'password': os.environ.get('ADMIN_PASSWORD', 'AdminPass123')}
TAG = str(int(time.time()))
PASS = FAIL = 0
FAILURES = []


def req(path, body=None, token=None, method=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {'content-type': 'application/json', 'x-forwarded-for': '203.0.113.77'}
    if token:
        headers['authorization'] = 'Bearer ' + token
    r = urllib.request.Request(API + path, data=data, method=method or ('POST' if body is not None else 'GET'), headers=headers)
    try:
        with urllib.request.urlopen(r, timeout=25) as x:
            return x.status, json.loads(x.read() or b'{}')
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b'{}')
        except Exception:
            return e.code, {}
    except Exception as e:
        return 0, {'error': str(e)}


def ck(name, ok, detail='', severity='HIGH', explain=''):
    global PASS, FAIL
    if ok:
        PASS += 1
        print(f'  PASS  {name}' + (f' — {detail}' if detail else ''))
    else:
        FAIL += 1
        FAILURES.append((severity, name, explain or detail))
        print(f'  FAIL  {name} — {detail}')


def section(title):
    print(f'\n[{title}]')


def balance(uid, _token=None):
    """Read straight from the local JSON database — the admin API has no per-user read."""
    try:
        for u in db_read().get('users', []):
            if str(u.get('id')) == str(uid):
                return float(u.get('balance') or 0)
    except Exception:
        pass
    return None


def db_read():
    with open(DB_PATH, 'r') as f:
        return json.load(f)


def db_write(data):
    with open(DB_PATH, 'w') as f:
        json.dump(data, f, indent=1)


# ── setup ────────────────────────────────────────────────────────────────────
s, j = req('/api/admin/login', ADMIN)
ADMIN_TOKEN = j.get('token') or ''
if not ADMIN_TOKEN:
    print('cannot log in as admin:', j)
    sys.exit(1)

s, j = req('/api/users/register', {'email': f'pay{TAG}@gmail.com', 'password': 'Staging123!', 'referralCode': 'U1'})
UID = str(((j.get('user') or {}).get('id')) or '')
s, j = req('/api/users/login', {'email': f'pay{TAG}@gmail.com', 'password': 'Staging123!'})
UTOK = j.get('token') or ''
ck('a test account can sign in', bool(UTOK and UID), f'id={UID}', 'CRITICAL', 'Cannot even create the test user.')

# give it spendable, withdrawable money: balance + boost profit, straight in the DB
data = db_read()
for u in data.get('users', []):
    if str(u.get('id')) == UID:
        u['balance'] = 500.0
        u['lifetimeProfit'] = 200.0
        u['boostProfitWithdrawn'] = 0
db_write(data)

# a clean, configured test method so the checks do not depend on seed data
s, j = req('/api/admin/payment-methods', {
    'id': 'PM-TESTWALLET', 'name': 'Test Wallet', 'category': 'EWALLET', 'logo': '🧪',
    'enabled': True, 'depositEnabled': True, 'withdrawEnabled': True,
    'userDeposit': True, 'userWithdraw': True, 'agentDeposit': True, 'agentWithdraw': True,
    'currencies': ['*'], 'countries': [], 'order': 5,
    'minDeposit': 1, 'maxDeposit': 1000, 'minWithdraw': 1, 'maxWithdraw': 1000,
    'depositFeePercent': 0, 'withdrawFeePercent': 2,
    'accountName': 'BoostPay Test', 'accountNumber': '01700000000',
}, token=ADMIN_TOKEN)
ck('an admin can create a payment method', s == 200 and (j.get('method') or {}).get('id') == 'PM-TESTWALLET',
   f'{s} {(j.get("error") or "")[:60]}', 'CRITICAL', 'Methods cannot be created.')

s, j = req('/api/admin/payment-methods', {
    'id': 'PM-TESTOTHER', 'name': 'Unfunded Test Wallet', 'category': 'EWALLET', 'logo': '🧪',
    'enabled': True, 'depositEnabled': True, 'withdrawEnabled': True,
    'userDeposit': True, 'userWithdraw': True, 'currencies': ['*'], 'countries': [],
    'minDeposit': 1, 'maxDeposit': 1000, 'minWithdraw': 1, 'maxWithdraw': 1000,
    'accountName': 'BoostPay Other Test', 'accountNumber': '01700000001',
}, token=ADMIN_TOKEN)
ck('a second test method is available for source-isolation checks', s == 200 and (j.get('method') or {}).get('id') == 'PM-TESTOTHER',
   f'{s} {(j.get("error") or "")[:60]}', 'HIGH', 'Could not create the method used to verify source isolation.')

s, j = req('/api/admin/withdrawal-policy', {
    'methodCapsEnabled': True, 'agentCapsEnabled': True,
    'singleMethodUnlimited': True, 'singleAgentUnlimited': True,
}, token=ADMIN_TOKEN)
ck('the admin can save audited source-policy settings', s == 200 and (j.get('policy') or {}).get('methodCapsEnabled') is True,
   f'{s} {(j.get("error") or "")[:60]}', 'HIGH', 'Source-policy configuration cannot be saved.')

# ── 1. catalogue ─────────────────────────────────────────────────────────────
section('1. the method catalogue')
s, j = req('/api/payment/methods?mode=deposit', token=UTOK)
ck('the catalogue needs a signed-in user', s == 200, f'{s}', 'CRITICAL', 'The list is public or broken.')
rows = j.get('methods') or []
ck('the configured method is listed for the user', any(m['id'] == 'PM-TESTWALLET' for m in rows), f'{len(rows)} methods', 'HIGH',
   'A configured method is hidden from the user.')
m0 = next((m for m in rows if m['id'] == 'PM-TESTWALLET'), {})
ck('the card carries limits, fee, processing time and the pay-to block',
   m0.get('min') == 1 and m0.get('max') == 1000 and m0.get('processingTime') and (m0.get('payTo') or {}).get('accountNumber'),
   json.dumps({k: m0.get(k) for k in ('min', 'max', 'feePercent', 'processingTime')}), 'HIGH', 'The card is missing the info the brief requires.')
s, j2 = req('/api/payment/methods?mode=deposit')
ck('an anonymous visitor gets nothing', s == 401, f'{s}', 'CRITICAL', 'Payment methods leak without a session.')

# recommendations are a position, not a copy
rec_ids = [m['id'] for m in rows if m.get('recommended')]
ck('a method cannot appear twice in the catalogue', len(rec_ids) == len(set(rec_ids)), f'{len(rec_ids)} recommended', 'HIGH',
   'Recommended methods are duplicated instead of featured.')

# ── 2. currency filtering ────────────────────────────────────────────────────
section('2. currency compatibility')
s, j = req('/api/admin/payment-methods', {'id': 'PM-USDONLY', 'name': 'USD only', 'category': 'BANK', 'currencies': ['USD'],
                                         'accountNumber': '123', 'enabled': True}, token=ADMIN_TOKEN)
s, j = req('/api/payment/methods?mode=deposit', token=UTOK)
codes = {m['id'] for m in (j.get('methods') or [])}
ck('a USD-only method is hidden from a non-USD account when it does not match',
   ('PM-USDONLY' in codes) == (j.get('currency') == 'USD'), f"currency={j.get('currency')} listed={'PM-USDONLY' in codes}",
   'HIGH', 'Currency compatibility is not applied.')
s, j = req('/api/user/deposit-request', {'methodId': 'PM-TESTWALLET', 'amount': 10, 'currency': 'EUR', 'reference': 'EURREF1'},
           token=UTOK)
ck('a deposit in a foreign currency is refused', s == 400 and 'Switch your display currency' in json.dumps(j), f'{s} {j.get("error")}',
   'CRITICAL', 'A request can choose its own currency/rate.')

# ── 3. deposits: pending until approved ──────────────────────────────────────
section('3. deposits')
s, j = req('/api/user/deposit-request', {'methodId': 'PM-TESTWALLET', 'amount': 25, 'reference': f'REF{TAG}A'}, token=UTOK)
DEP = (j.get('request') or {})
ck('a deposit is accepted as a PENDING request', s == 200 and DEP.get('status') == 'PENDING', f'{s} {DEP.get("id")}', 'CRITICAL',
   'A deposit request cannot be submitted.')
before = balance(UID, ADMIN_TOKEN)
ck('a pending deposit does not change the balance', before == 500.0, f'balance={before}', 'CRITICAL',
   'A deposit credited the wallet without approval.')

s, j = req('/api/user/deposit-request', {'methodId': 'PM-TESTWALLET', 'amount': 25, 'reference': f'REF{TAG}A'}, token=UTOK)
ck('the same reference cannot be submitted twice', s == 409, f'{s} {j.get("error")}', 'CRITICAL', 'Duplicate deposits are accepted.')

s, j = req('/api/user/deposit-request', {'methodId': 'PM-TESTWALLET', 'amount': 0, 'reference': f'REF{TAG}B'}, token=UTOK)
ck('a zero deposit is refused', s == 400, f'{s}', 'HIGH', 'A zero deposit is stored.')
s, j = req('/api/user/deposit-request', {'methodId': 'PM-TESTWALLET', 'amount': 5000, 'reference': f'REF{TAG}C'}, token=UTOK)
ck('a deposit above the method maximum is refused', s == 400, f'{s} {j.get("error")}', 'HIGH', 'Method limits are not enforced.')
s, j = req('/api/user/deposit-request', {'methodId': 'PM-TESTWALLET', 'amount': 10, 'reference': 'x'}, token=UTOK)
ck('a deposit without a usable reference is refused', s == 400, f'{s}', 'HIGH', 'Unverifiable deposits are accepted.')

# an explicit idempotency key must not create a second request, and a missing key
# must never be treated as one (that bug swallowed every follow-up deposit)
idem_key = f'dep-{TAG}'
s, j = req('/api/user/deposit-request', {'methodId': 'PM-TESTWALLET', 'amount': 5, 'reference': f'REF{TAG}E', 'idempotencyKey': idem_key}, token=UTOK)
id1 = (j.get('request') or {}).get('id')
s, j = req('/api/user/deposit-request', {'methodId': 'PM-TESTWALLET', 'amount': 5, 'reference': f'REF{TAG}E', 'idempotencyKey': idem_key}, token=UTOK)
ck('the same deposit idempotency key returns the same request',
   (j.get('request') or {}).get('id') == id1, f'{s} {id1} vs {(j.get("request") or {}).get("id")}', 'CRITICAL',
   'A retried deposit created a second request.')
s, j = req('/api/admin/payment-requests/deposit/review', {'id': id1, 'action': 'REJECT', 'reason': 'dup test'}, token=ADMIN_TOKEN)

s, j = req('/api/admin/payment-requests?type=deposit&status=PENDING', token=ADMIN_TOKEN)
pending = [r for r in (j.get('requests') or []) if r.get('id') == DEP.get('id')]
ck('the deposit shows up in the admin queue', len(pending) == 1, f'{len(pending)} found', 'HIGH', 'Admins cannot see the queue.')

s, j = req('/api/payment/methods?mode=withdraw', token=UTOK)
withdraw_ids = {m.get('id') for m in (j.get('methods') or [])}
ck('a pending deposit does not unlock a withdrawal method', 'PM-TESTWALLET' not in withdraw_ids,
   f'{s} listed={sorted(withdraw_ids)}', 'CRITICAL', 'An unverified deposit created withdrawal source allowance.')

s, j = req('/api/admin/payment-requests/deposit/review', {'id': DEP.get('id'), 'action': 'APPROVE'}, token=UTOK)
ck('a normal user cannot approve a deposit', s in (401, 403), f'{s}', 'CRITICAL', 'Users can credit their own wallet.')

s, j = req('/api/admin/payment-requests/deposit/review', {'id': DEP.get('id'), 'action': 'APPROVE'}, token=ADMIN_TOKEN)
after = balance(UID, ADMIN_TOKEN)
ck('approving credits the wallet exactly once', s == 200 and abs((after or 0) - 525.0) < 1e-6, f'{s} balance={after}', 'CRITICAL',
   'The approval did not credit the balance correctly.')

s, j = req('/api/admin/payment-requests/deposit/review', {'id': DEP.get('id'), 'action': 'APPROVE'}, token=ADMIN_TOKEN)
after2 = balance(UID, ADMIN_TOKEN)
ck('approving the same deposit again is refused and credits nothing', s == 409 and after2 == after, f'{s} balance={after2}',
   'CRITICAL', 'A deposit can be credited twice.')

s, edited_dep = req('/api/admin/payment-requests/deposit', {
    'id': DEP.get('id'), 'methodId': 'PM-TESTWALLET', 'sourceAgentId': '', 'amountUsd': 30,
}, token=ADMIN_TOKEN, method='PATCH')
updated_balance = balance(UID, ADMIN_TOKEN)
ck('an approved deposit amount edit reconciles balance and source amount',
   s == 200 and abs((updated_balance or 0) - ((after or 0) + 5)) < 1e-6
   and abs(float((edited_dep.get('request') or {}).get('amountUsd') or 0) - 30) < 1e-6,
   f'{s} balance={updated_balance} request={((edited_dep.get("request") or {}).get("amountUsd"))}',
   'CRITICAL', 'Approved deposit edits did not reconcile the credited balance/source.')
after = updated_balance
s, source_info = req(f'/api/admin/withdrawal-sources?userId={UID}&methodId=PM-TESTWALLET', token=ADMIN_TOKEN)
ck('the source-cap view reflects the corrected approved deposit amount',
   s == 200 and abs(float(source_info.get('methodDepositedUsd') or 0) - 30) < 1e-6,
   f'{s} deposited={source_info.get("methodDepositedUsd")}', 'HIGH', 'The source ceiling did not update after a deposit correction.')

s, j = req('/api/payment/methods?mode=withdraw', token=UTOK)
withdraw_ids = {m.get('id') for m in (j.get('methods') or [])}
ck('the funded withdrawal method is visible and an unfunded method is hidden',
   'PM-TESTWALLET' in withdraw_ids and 'PM-TESTOTHER' not in withdraw_ids and 'PM-TG-AGENT' not in withdraw_ids,
   f'{s} listed={sorted(withdraw_ids)}', 'HIGH', 'Withdrawal options are not filtered to the user’s verified source.')

# per-user visibility/caps are independent of global method settings and enforced server-side
section('3b. per-user withdrawal controls')
controls_path = f'/api/admin/users/{UID}/withdrawal-controls'
s, controls = req(controls_path, token=ADMIN_TOKEN)
source_row = next((m for m in (controls.get('methods') or []) if m.get('id') == 'PM-TESTWALLET'), {})
ck('Admin sees this user’s credited source and current per-user controls',
   s == 200 and abs(float(source_row.get('creditedUsd') or 0) - 30) < 1e-6,
   f'{s} credited={source_row.get("creditedUsd")}', 'HIGH', 'The per-user settings view has no source-backed baseline.')

s, above_source = req(controls_path, {
    'hiddenMethodIds': [], 'methodCapOverridesUsd': {'PM-TESTWALLET': 31}, 'fixedCashAgentId': '',
}, token=ADMIN_TOKEN)
ck('Admin cannot set a method cap above its credited source',
   s == 400 and 'cannot exceed' in str(above_source.get('error', '')),
   f'{s} {above_source.get("error")}', 'CRITICAL', 'A per-user source cap can be raised above verified deposits.')

s, hidden_controls = req(controls_path, {
    'hiddenMethodIds': ['PM-TESTWALLET'], 'methodCapOverridesUsd': {'PM-TESTWALLET': 10}, 'fixedCashAgentId': '',
}, token=ADMIN_TOKEN)
ck('Admin can save per-user visibility and a reduce-only cap',
   s == 200 and 'PM-TESTWALLET' in ((hidden_controls.get('controls') or {}).get('hiddenMethodIds') or []),
   f'{s} {hidden_controls.get("error", "")}', 'HIGH', 'Per-user withdrawal settings were not stored.')
s, deposit_catalog = req('/api/payment/methods?mode=deposit', token=UTOK)
ck('hiding a withdrawal method does not hide its deposit method',
   'PM-TESTWALLET' in {m.get('id') for m in (deposit_catalog.get('methods') or [])},
   f'{s}', 'HIGH', 'Per-user withdrawal visibility affected deposits.')
s, withdraw_catalog = req('/api/payment/methods?mode=withdraw', token=UTOK)
ck('the hidden method is removed from only this user’s withdrawal catalogue',
   'PM-TESTWALLET' not in {m.get('id') for m in (withdraw_catalog.get('methods') or [])},
   f'{s}', 'CRITICAL', 'A hidden method remains user-visible.')
s, hidden_submit = req('/api/user/withdraw-request', {
    'methodId': 'PM-TESTWALLET', 'amount': 1, 'destination': {'accountName': 'Test Holder', 'accountNumber': '01800000000'},
}, token=UTOK)
ck('a hidden method is also blocked by the withdrawal API',
   s == 403, f'{s} {hidden_submit.get("error")}', 'CRITICAL', 'Client-side hiding can be bypassed.')

s, cap_controls = req(controls_path, {
    'hiddenMethodIds': [], 'methodCapOverridesUsd': {'PM-TESTWALLET': 10}, 'fixedCashAgentId': '',
}, token=ADMIN_TOKEN)
s, capped_catalog = req('/api/payment/methods?mode=withdraw', token=UTOK)
capped_method = next((m for m in (capped_catalog.get('methods') or []) if m.get('id') == 'PM-TESTWALLET'), {})
ck('the user catalogue reports the Admin-reduced source allowance',
   s == 200 and capped_method.get('sourcePolicy', {}).get('methodCapEnabled') is True
   and abs(float(capped_method.get('sourcePolicy', {}).get('methodAvailableUsd') or 0) - 10) < 1e-6,
   f'{s} available={capped_method.get("sourcePolicy", {}).get("methodAvailableUsd")}', 'HIGH', 'The lower per-user cap is not reflected in the user view.')
sync_user = next((u for u in db_read().get('users', []) if str(u.get('id')) == UID), {})
sync_user['withdrawalControls'] = {'hiddenMethodIds': ['PM-TESTWALLET'], 'methodCapOverridesUsd': {'PM-TESTWALLET': 30}, 'preferredCashAgentId': '', 'fixedCashAgentId': ''}
sync_user['withdrawalSourceProfitGrowthUsd'] = {'methods': {'PM-TESTWALLET': 9999}, 'agents': {'AGT-1': 9999}}
s, sync_result = req('/api/sync', {'users': [sync_user]}, token=UTOK)
s, after_sync_controls = req(controls_path, token=ADMIN_TOKEN)
saved_user = next((u for u in db_read().get('users', []) if str(u.get('id')) == UID), {})
saved_growth = saved_user.get('withdrawalSourceProfitGrowthUsd') or {}
ck('client /sync cannot replace Admin controls or forge source profit growth',
   s == 200 and after_sync_controls.get('controls', {}).get('methodCapOverridesUsd', {}).get('PM-TESTWALLET') == 10
   and 'PM-TESTWALLET' not in (after_sync_controls.get('controls', {}).get('hiddenMethodIds') or [])
   and not (saved_growth.get('methods') or {}).get('PM-TESTWALLET')
   and not (saved_growth.get('agents') or {}).get('AGT-1'),
   f'{s} sync={sync_result.get("success")} controls={after_sync_controls.get("controls")}',
   'CRITICAL', 'A stale client sync overwrote per-user Admin withdrawal rules.')
s, over_user_cap = req('/api/user/withdraw-request', {
    'methodId': 'PM-TESTWALLET', 'amount': 11, 'destination': {'accountName': 'Test Holder', 'accountNumber': '01800000000'},
}, token=UTOK)
ck('server-side method withdrawal enforcement respects the reduced user cap',
   s == 400 and 'remaining withdrawal of $10.00' in str(over_user_cap.get('error', '')),
   f'{s} {over_user_cap.get("error")}', 'CRITICAL', 'A user can exceed the Admin-reduced method cap.')
req(controls_path, {'hiddenMethodIds': [], 'methodCapOverridesUsd': {}, 'fixedCashAgentId': ''}, token=ADMIN_TOKEN)

s, j = req('/api/admin/withdrawal-policy', {'singleMethodUnlimited': False}, token=ADMIN_TOKEN)
source_dest = {'accountName': 'Test Holder', 'accountNumber': '01800000000'}
s, cap_error = req('/api/user/withdraw-request', {
    'methodId': 'PM-TESTWALLET', 'amount': 31, 'destination': source_dest,
}, token=UTOK)
ck('with the sole-method exception off, withdrawal cannot exceed that method source',
   s == 400 and 'remaining withdrawal of $30.00' in str(cap_error.get('error', '')),
   f'{s} {cap_error.get("error")}', 'CRITICAL', 'The method source ceiling is not enforced.')
s, cross_error = req('/api/user/withdraw-request', {
    'methodId': 'PM-TESTOTHER', 'amount': 1, 'destination': source_dest,
}, token=UTOK)
ck('withdrawal through a different, unfunded method is refused',
   s == 400 and 'remaining withdrawal of $0.00' in str(cross_error.get('error', '')),
   f'{s} {cross_error.get("error")}', 'CRITICAL', 'A user can withdraw through a method they did not fund.')
req('/api/admin/withdrawal-policy', {'singleMethodUnlimited': True}, token=ADMIN_TOKEN)

# policy/deposit edits must leave an audit trail
logged_actions = {row.get('action') for row in db_read().get('auditLogs', [])}
ck('policy and deposit-source edits are audit-logged',
   'WITHDRAWAL_POLICY_UPDATED' in logged_actions and 'DEPOSIT_SOURCE_UPDATED' in logged_actions,
   str(sorted(action for action in logged_actions if action and ('WITHDRAWAL' in action or 'DEPOSIT_SOURCE' in action)),),
   'HIGH', 'A source-policy change was not written to the audit log.')

# rejected deposit never credits
s, j = req('/api/user/deposit-request', {'methodId': 'PM-TESTWALLET', 'amount': 10, 'reference': f'REF{TAG}D'}, token=UTOK)
DEP2 = (j.get('request') or {}).get('id')
s, edited_pending_dep = req('/api/admin/payment-requests/deposit', {
    'id': DEP2, 'methodId': 'PM-TESTOTHER', 'sourceAgentId': '', 'amountUsd': 12,
}, token=ADMIN_TOKEN, method='PATCH')
ck('an admin can edit a pending deposit method/source/amount without crediting it',
   s == 200 and (edited_pending_dep.get('request') or {}).get('methodId') == 'PM-TESTOTHER'
   and abs(float((edited_pending_dep.get('request') or {}).get('amountUsd') or 0) - 12) < 1e-6
   and balance(UID, ADMIN_TOKEN) == after,
   f'{s} method={(edited_pending_dep.get("request") or {}).get("methodId")} balance={balance(UID, ADMIN_TOKEN)}',
   'HIGH', 'Pending deposit corrections did not persist or incorrectly credited the wallet.')
s, j = req('/api/admin/payment-requests/deposit/review', {'id': DEP2, 'action': 'REJECT', 'reason': 'not found'}, token=ADMIN_TOKEN)
ck('rejecting a deposit leaves the balance untouched', s == 200 and balance(UID, ADMIN_TOKEN) == after,
   f'{s} balance={balance(UID, ADMIN_TOKEN)}', 'CRITICAL', 'A rejected deposit still credited money.')

# a method with no receiving account cannot take money
s, j = req('/api/admin/payment-methods', {'id': 'PM-NOACCT', 'name': 'Unconfigured', 'category': 'EWALLET', 'currencies': ['*'],
                                         'accountNumber': ''}, token=ADMIN_TOKEN)
s, j = req('/api/payment/methods?mode=deposit', token=UTOK)
ck('a method without a receiving account is not offered', 'PM-NOACCT' not in {m['id'] for m in (j.get('methods') or [])},
   f'{s}', 'HIGH', 'Users can pick a method that cannot receive the money.')

# ── 4. withdrawals ───────────────────────────────────────────────────────────
section('4. withdrawals')
dest = {'accountName': 'Test Holder', 'accountNumber': '01800000000'}
s, j = req('/api/user/withdraw-request', {'methodId': 'PM-TESTWALLET', 'amount': 50, 'destination': dest}, token=UTOK)
WDR = (j.get('request') or {})
ck('a withdrawal is accepted and debited immediately', s == 200 and WDR.get('status') == 'PENDING'
   and abs(float(WDR.get('amountUsd') or 0) - 50) < 1e-6, f'{s} {WDR.get("id")}', 'CRITICAL', 'Withdrawals cannot be requested.')
b1 = balance(UID, ADMIN_TOKEN)
ck('the wallet dropped by the requested amount', abs((b1 or 0) - (after - 50)) < 1e-6, f'balance={b1} expected={after - 50}',
   'CRITICAL', 'The pending withdrawal was not held from the balance.')
ck('the fee is worked out from the method configuration', abs(float(WDR.get('feeUsd') or 0) - 1) < 1e-6 and
   abs(float(WDR.get('netUsd') or 0) - 49) < 1e-6, f"fee={WDR.get('feeUsd')} net={WDR.get('netUsd')}", 'HIGH',
   'Withdrawal fees are wrong.')

s, j = req('/api/user/withdraw-request', {'methodId': 'PM-TESTWALLET', 'amount': 100000, 'destination': dest}, token=UTOK)
ck('a withdrawal above the method maximum is refused', s == 400, f'{s} {j.get("error")}', 'HIGH', 'Method limits are ignored.')
s, j = req('/api/user/withdraw-request', {'methodId': 'PM-TESTWALLET', 'amount': 5, 'destination': {}}, token=UTOK)
ck('a withdrawal without destination details is refused', s == 400, f'{s}', 'HIGH', 'Payouts can be created with no destination.')

# duplicate / idempotent
key = f'idem-{TAG}'
s, j = req('/api/user/withdraw-request', {'methodId': 'PM-TESTWALLET', 'amount': 10, 'destination': dest, 'idempotencyKey': key}, token=UTOK)
first_id = (j.get('request') or {}).get('id')
b_after_first = balance(UID, ADMIN_TOKEN)
s2, j2 = req('/api/user/withdraw-request', {'methodId': 'PM-TESTWALLET', 'amount': 10, 'destination': dest, 'idempotencyKey': key}, token=UTOK)
b_after_second = balance(UID, ADMIN_TOKEN)
ck('the same idempotency key cannot debit twice', b_after_first == b_after_second and
   (j2.get('request') or {}).get('id') == first_id, f'{s2} {b_after_first}->{b_after_second}', 'CRITICAL',
   'A retried withdrawal debited the wallet twice.')

# only boosted profit
data = db_read()
for u in data.get('users', []):
    if str(u.get('id')) == UID:
        u['lifetimeProfit'] = 0
        u['boostProfitWithdrawn'] = 0
db_write(data)
s, j = req('/api/user/withdraw-request', {'methodId': 'PM-TESTWALLET', 'amount': 5, 'destination': dest}, token=UTOK)
ck('a balance that never boosted cannot be withdrawn', s == 400 and 'boost' in json.dumps(j).lower(),
   f'{s} {str(j.get("error"))[:60]}', 'CRITICAL', 'Un-boosted money can leave through a payment method.')
data = db_read()
for u in data.get('users', []):
    if str(u.get('id')) == UID:
        u['lifetimeProfit'] = 400.0
db_write(data)

# reject → refund
b_before_reject = balance(UID, ADMIN_TOKEN)
s, j = req('/api/admin/payment-requests/withdraw/review', {'id': WDR.get('id'), 'action': 'REJECT', 'reason': 'wrong account'}, token=ADMIN_TOKEN)
b2 = balance(UID, ADMIN_TOKEN)
ck('rejecting a withdrawal refunds it exactly once', s == 200 and abs((b2 or 0) - ((b_before_reject or 0) + 50)) < 1e-6,
   f'{s} balance={b2} before={b_before_reject}',
   'CRITICAL', 'A rejected withdrawal was not refunded.')
s, j = req('/api/admin/payment-requests/withdraw/review', {'id': WDR.get('id'), 'action': 'REJECT'}, token=ADMIN_TOKEN)
ck('the same rejection cannot refund twice', s == 409 and balance(UID, ADMIN_TOKEN) == b2, f'{s}', 'CRITICAL',
   'Repeated rejections mint money.')

# A second approved source is used to exercise an Admin's pending method reassignment.
s, j = req('/api/user/deposit-request', {'methodId': 'PM-TESTOTHER', 'amount': 12, 'reference': f'REF{TAG}F'}, token=UTOK)
DEP3 = (j.get('request') or {}).get('id')
s, j = req('/api/admin/payment-requests/deposit/review', {'id': DEP3, 'action': 'APPROVE'}, token=ADMIN_TOKEN)
ck('a second payment-method deposit is verified for the admin edit test', s == 200, f'{s} {j.get("error", "")}', 'HIGH',
   'Could not establish a second verified method source.')

# approve → completed, no further balance change
s, j = req('/api/user/withdraw-request', {'methodId': 'PM-TESTWALLET', 'amount': 20, 'destination': dest}, token=UTOK)
W2 = (j.get('request') or {}).get('id')
held = balance(UID, ADMIN_TOKEN)

# Admin may reassign and adjust a pending request, but must pass the new method's source cap.
s, edited_withdraw = req('/api/admin/payment-requests/withdraw', {
    'id': W2, 'methodId': 'PM-TESTOTHER', 'agentId': '', 'amountUsd': 8,
    'destination': dest,
}, token=ADMIN_TOKEN, method='PATCH')
reconciled_balance = balance(UID, ADMIN_TOKEN)
ck('an admin can change pending withdrawal method and amount with balance/hold reconciliation',
   s == 200 and (edited_withdraw.get('request') or {}).get('methodId') == 'PM-TESTOTHER'
   and abs(float((edited_withdraw.get('request') or {}).get('amountUsd') or 0) - 8) < 1e-6
   and abs((reconciled_balance or 0) - ((held or 0) + 12)) < 1e-6,
   f'{s} method={(edited_withdraw.get("request") or {}).get("methodId")} amount={(edited_withdraw.get("request") or {}).get("amountUsd")} balance={reconciled_balance}',
   'CRITICAL', 'Pending withdrawal edits did not reconcile the user balance, boosted-profit hold, or source.')

s, j = req('/api/admin/payment-requests/withdraw/review', {'id': W2, 'action': 'APPROVE', 'payoutRef': 'BK123'}, token=ADMIN_TOKEN)
ck('marking a withdrawal paid keeps the balance as held', s == 200 and balance(UID, ADMIN_TOKEN) == reconciled_balance
   and (j.get('request') or {}).get('status') == 'COMPLETED' and (j.get('request') or {}).get('methodId') == 'PM-TESTOTHER',
   f'{s} balance={balance(UID, ADMIN_TOKEN)}', 'CRITICAL', 'Paying a withdrawal touched the balance a second time or lost its edited method.')
s, locked_edit = req('/api/admin/payment-requests/withdraw', {'id': W2, 'amountUsd': 1}, token=ADMIN_TOKEN, method='PATCH')
ck('a paid/completed withdrawal cannot be edited', s == 409, f'{s} {locked_edit.get("error")}', 'CRITICAL',
   'An admin edit changed a completed payout.')

audit_actions = {row.get('action') for row in db_read().get('auditLogs', [])}
ck('pending deposit and withdrawal corrections are audit-logged',
   'DEPOSIT_SOURCE_UPDATED' in audit_actions and 'WITHDRAWAL_ADMIN_EDITED' in audit_actions,
   str(sorted(action for action in audit_actions if action and ('DEPOSIT_SOURCE' in action or 'WITHDRAWAL_ADMIN' in action)),),
   'HIGH', 'An Admin payment-request edit was not written to the audit log.')

# Cash-agent source cap: a separate source per cash agent, with pending payouts reserved.
# This uses the isolated local test DB to create two credited agent deposits.
data = db_read()
user_row = next((u for u in data.get('users', []) if str(u.get('id')) == UID), None)
if user_row:
    user_row['balance'] = float(user_row.get('balance') or 0) + 35
    user_row['lifetimeProfit'] = max(1000.0, float(user_row.get('lifetimeProfit') or 0))
    user_row['boostProfitWithdrawn'] = float(user_row.get('boostProfitWithdrawn') or 0)
data.setdefault('agents', [])
for aid, name in [('AGT-POLICY-A', 'Policy Cash A'), ('AGT-POLICY-B', 'Policy Cash B')]:
    if not any(str(a.get('id')) == aid for a in data['agents']):
        data['agents'].append({'id': aid, 'name': name, 'balance': 0, 'isActive': True, 'contacts': {}})
data.setdefault('transactions', [])
data['transactions'].extend([
    {'id': 'TX-POLICY-A-' + TAG, 'userId': UID, 'type': 'AGENT_TRANSFER_RECEIVED', 'amount': 15, 'agentId': 'AGT-POLICY-A'},
    {'id': 'TX-POLICY-B-' + TAG, 'userId': UID, 'type': 'AGENT_TRANSFER_RECEIVED', 'amount': 20, 'agentId': 'AGT-POLICY-B'},
])
data.setdefault('config', {}).setdefault('agentSettings', {}).update({
    'enabled': True, 'feePercentOnUserSend': 0, 'minUserSend': 1, 'maxUserSend': 1000,
})
data.setdefault('paymentMeta', {}).setdefault('withdrawalPolicy', {}).update({
    'agentCapsEnabled': True, 'singleAgentUnlimited': False,
})
db_write(data)

# Create a local-only agent account so the claim endpoint can be checked too.
claim_agent_email = f'claim{TAG}@gmail.com'
s, claim_agent_signup = req('/api/agent/register', {
    'email': claim_agent_email, 'password': 'Staging123!', 'name': 'Policy Claim Agent',
})
claim_agent_token = claim_agent_signup.get('token') or ''
claim_agent_id = str((claim_agent_signup.get('agent') or {}).get('id') or '')
ck('the isolated test can create an authenticated claim-agent account',
   s == 200 and bool(claim_agent_token and claim_agent_id.startswith('AGT-')),
   f'{s} {claim_agent_id}', 'HIGH', 'Could not create the local Cash Agent used to exercise payout claim enforcement.')
if not claim_agent_token or not claim_agent_id.startswith('AGT-'):
    sys.exit(1)
s, claim_agent_me = req('/api/agent/me', token=claim_agent_token)
ck('the isolated agent account is persisted and authenticated',
   s == 200 and (claim_agent_me.get('agent') or {}).get('id') == claim_agent_id,
   f'{s} {claim_agent_me.get("error", "")}', 'HIGH', 'The isolated test agent could not authenticate after registration.')
data = db_read()
data.setdefault('transactions', []).append({
    'id': 'TX-POLICY-CLAIM-' + TAG, 'userId': UID, 'type': 'AGENT_TRANSFER_RECEIVED',
    'amount': 5, 'agentId': claim_agent_id,
})
db_write(data)

s, cash_catalog = req('/api/payment/methods?mode=withdraw', token=UTOK)
cash_ids = {m.get('id') for m in (cash_catalog.get('methods') or [])}
ck('a credited cash-agent source unlocks the Cash Agent withdrawal option',
   s == 200 and 'PM-TG-AGENT' in cash_ids, f'{s} listed={sorted(cash_ids)}',
   'HIGH', 'The cash-agent withdrawal option does not follow the matching cash source.')
s, agent_list = req('/api/agents', token=UTOK)
source_amounts = {a.get('id'): a.get('sourceAvailableUsd') for a in agent_list.get('agents', [])}
ck('the agent picker shows only the user’s separate source allowances',
   s == 200 and source_amounts.get('AGT-POLICY-A') == 15 and source_amounts.get('AGT-POLICY-B') == 20,
   str(source_amounts), 'HIGH', 'Cash-agent options do not show source-specific limits.')

cash_controls_path = f'/api/admin/users/{UID}/withdrawal-controls'
base_cash_controls = {
    'hiddenMethodIds': [], 'methodCapOverridesUsd': {},
    'preferredCashAgentId': '', 'fixedCashAgentId': '',
}
s, raised_cash_cap = req(cash_controls_path, {
    **base_cash_controls, 'agentCapOverridesUsd': {'AGT-POLICY-A': 25},
}, token=ADMIN_TOKEN)
s, cash_control_view = req(cash_controls_path, token=ADMIN_TOKEN)
agent_control_rows = {a.get('id'): a for a in (cash_control_view.get('cashAgents') or [])}
agent_a_control = agent_control_rows.get('AGT-POLICY-A') or {}
ck('Admin can raise one user’s AGT lifetime source allowance above credited deposits',
   s == 200 and abs(float(agent_a_control.get('sourceDepositedUsd') or 0) - 15) < 1e-6
   and abs(float(agent_a_control.get('sourceAvailableUsd') or 0) - 25) < 1e-6
   and abs(float(agent_a_control.get('adminCapUsd') or 0) - 25) < 1e-6
   and agent_a_control.get('sourceCapEnabled') is True,
   f'{s} AGT-POLICY-A={agent_a_control}', 'CRITICAL', 'Cash Agent source allowance cannot be adjusted per user in Admin.')
s, raised_agent_list = req('/api/agents', token=UTOK)
raised_sources = {a.get('id'): a for a in (raised_agent_list.get('agents') or [])}
ck('the cash-out picker shows the user-specific raised AGT allowance',
   s == 200 and raised_sources.get('AGT-POLICY-A', {}).get('sourceCapEnabled') is True
   and abs(float(raised_sources.get('AGT-POLICY-A', {}).get('sourceAvailableUsd') or 0) - 25) < 1e-6,
   str(raised_sources.get('AGT-POLICY-A')), 'HIGH', 'The user-side agent picker did not receive the Admin source cap.')
s, raised_cap_over = req('/api/user/send-to-agent', {
    'agentId': 'AGT-POLICY-A', 'amount': 26, 'currency': 'USD', 'idempotencyKey': 'cash-raised-over-' + TAG,
}, token=UTOK)
ck('the raised AGT allowance is still server-enforced',
   s == 400 and 'remaining withdrawal of $25.00' in str(raised_cap_over.get('error', '')),
   f'{s} {raised_cap_over.get("error")}', 'CRITICAL', 'A user bypassed the Admin-adjusted AGT allowance.')

# A reduced cap must also be honored by the agent's claim endpoint, including
# when the global AGT cap switch is disabled after the user creates a payout.
s, claim_cap_saved = req(cash_controls_path, {
    **base_cash_controls, 'agentCapOverridesUsd': {
        'AGT-POLICY-A': 25, claim_agent_id: 10,
    },
}, token=ADMIN_TOKEN)
s, claim_cap_view = req(cash_controls_path, token=ADMIN_TOKEN)
claim_agent_row = next((a for a in (claim_cap_view.get('cashAgents') or []) if a.get('id') == claim_agent_id), {})
ck('Admin can configure a source allowance for an authenticated AGT account',
   s == 200 and abs(float(claim_agent_row.get('sourceDepositedUsd') or 0) - 5) < 1e-6
   and abs(float(claim_agent_row.get('adminCapUsd') or 0) - 10) < 1e-6
   and abs(float(claim_agent_row.get('sourceAvailableUsd') or 0) - 10) < 1e-6,
   f'{s} {claim_agent_row}', 'HIGH', 'The per-user AGT lifetime source cap did not apply to the selected cash agent.')
s, claim_payout = req('/api/user/send-to-agent', {
    'agentId': claim_agent_id, 'amount': 5, 'currency': 'USD', 'idempotencyKey': 'claim-cap-' + TAG,
}, token=UTOK)
ck('a payout can be reserved under the per-user AGT allowance before its cap changes',
   s == 200 and claim_payout.get('status') == 'PENDING' and claim_payout.get('agentId') == claim_agent_id,
   f'{s} payout={claim_payout.get("payoutId")}', 'HIGH', 'Could not create the isolated pending payout for claim enforcement.')
s, lowered_claim_cap = req(cash_controls_path, {
    **base_cash_controls, 'agentCapOverridesUsd': {
        'AGT-POLICY-A': 25, claim_agent_id: 4,
    },
}, token=ADMIN_TOKEN)
s, _ = req('/api/admin/withdrawal-policy', {'agentCapsEnabled': False}, token=ADMIN_TOKEN)
s, claim_blocked = req('/api/agent/redeem', {'code': claim_payout.get('claimCode')}, token=claim_agent_token)
ck('an agent cannot claim a pending payout above the reduced per-user cap when global caps are off',
   s == 409 and 'source allowance of $4.00' in str(claim_blocked.get('error', '')),
   f'{s} {claim_blocked.get("error")}', 'CRITICAL', 'A pending payout bypassed the reduced AGT source allowance at claim time.')
s, claim_cancelled = req(f'/api/user/agent-payouts/{claim_payout.get("payoutId")}/cancel', {}, token=UTOK)
ck('the rejected local claim test payout can be cancelled and refunded',
   s == 200, f'{s} {claim_cancelled.get("error", "")}', 'HIGH', 'Could not clean up the isolated pending claim test payout.')
s, _ = req('/api/admin/withdrawal-policy', {'agentCapsEnabled': True}, token=ADMIN_TOKEN)

s, lowered_cash_cap = req(cash_controls_path, {
    **base_cash_controls, 'agentCapOverridesUsd': {'AGT-POLICY-A': 8},
}, token=ADMIN_TOKEN)
s, lowered_cash_view = req(cash_controls_path, token=ADMIN_TOKEN)
lowered_agent_a = next((a for a in (lowered_cash_view.get('cashAgents') or []) if a.get('id') == 'AGT-POLICY-A'), {})
ck('Admin can lower the user’s AGT remaining source allowance',
   s == 200 and abs(float(lowered_agent_a.get('sourceAvailableUsd') or 0) - 8) < 1e-6,
   f'{s} remaining={lowered_agent_a.get("sourceAvailableUsd")}', 'CRITICAL', 'A per-user AGT source allowance could not be reduced.')

# Per-user AGT overrides remain enforceable even when the global agent-source switch is off.
s, _ = req('/api/admin/withdrawal-policy', {'agentCapsEnabled': False}, token=ADMIN_TOKEN)
s, override_with_global_off = req('/api/agents', token=UTOK)
off_agent_a = next((a for a in (override_with_global_off.get('agents') or []) if a.get('id') == 'AGT-POLICY-A'), {})
ck('a per-user AGT override remains visible/enforced with global agent caps disabled',
   s == 200 and override_with_global_off.get('agentCapsEnabled') is False
   and off_agent_a.get('sourceCapEnabled') is True and abs(float(off_agent_a.get('sourceAvailableUsd') or 0) - 8) < 1e-6,
   f'{s} {off_agent_a}', 'CRITICAL', 'A per-user AGT cap was lost when global source caps were switched off.')
s, off_cap_over = req('/api/user/send-to-agent', {
    'agentId': 'AGT-POLICY-A', 'amount': 9, 'currency': 'USD', 'idempotencyKey': 'cash-off-over-' + TAG,
}, token=UTOK)
ck('global-off does not bypass a user-specific AGT source cap',
   s == 400 and 'remaining withdrawal of $8.00' in str(off_cap_over.get('error', '')),
   f'{s} {off_cap_over.get("error")}', 'CRITICAL', 'A user-specific cap was ignored by the payout endpoint.')
s, _ = req('/api/admin/withdrawal-policy', {'agentCapsEnabled': True}, token=ADMIN_TOKEN)
s, cleared_cash_cap = req(cash_controls_path, {
    **base_cash_controls, 'agentCapOverridesUsd': {},
}, token=ADMIN_TOKEN)

s, hidden_cash = req(cash_controls_path, {
    'hiddenMethodIds': ['PM-TG-AGENT'], 'methodCapOverridesUsd': {}, 'agentCapOverridesUsd': {}, 'preferredCashAgentId': '', 'fixedCashAgentId': '',
}, token=ADMIN_TOKEN)
s, hidden_agent_data = req('/api/agents', token=UTOK)
ck('per-user hidden Cash Agent setting is reflected in the cash-out API',
   s == 200 and hidden_agent_data.get('cashAgentWithdrawalVisible') is False,
   f'{s} visible={hidden_agent_data.get("cashAgentWithdrawalVisible")}', 'HIGH', 'Cash Agent visibility is only applied to the payment catalogue.')
s, hidden_cash_submit = req('/api/user/send-to-agent', {
    'agentId': 'AGT-POLICY-A', 'amount': 1, 'currency': 'USD', 'idempotencyKey': 'hidden-cash-' + TAG,
}, token=UTOK)
ck('a hidden Cash Agent withdrawal is rejected by the server',
   s == 403 and 'disabled for your account' in str(hidden_cash_submit.get('error', '')),
   f'{s} {hidden_cash_submit.get("error")}', 'CRITICAL', 'A user can bypass Cash Agent visibility.')
req(cash_controls_path, {'hiddenMethodIds': [], 'methodCapOverridesUsd': {}, 'preferredCashAgentId': '', 'fixedCashAgentId': ''}, token=ADMIN_TOKEN)

s, cap_error = req('/api/user/send-to-agent', {
    'agentId': 'AGT-POLICY-A', 'amount': 16, 'currency': 'USD', 'idempotencyKey': 'cash-over-' + TAG,
}, token=UTOK)
ck('cash withdrawal cannot exceed the chosen cash agent’s deposit source',
   s == 400 and 'remaining withdrawal of $15.00' in str(cap_error.get('error', '')),
   f'{s} {cap_error.get("error")}', 'CRITICAL', 'Cash-agent withdrawal source cap is not enforced.')

s, cash_request = req('/api/user/send-to-agent', {
    'agentId': 'AGT-POLICY-A', 'amount': 10, 'currency': 'USD', 'idempotencyKey': 'cash-pending-' + TAG,
}, token=UTOK)
cash_payout = {
    'id': cash_request.get('payoutId'), 'status': cash_request.get('status'),
    'agentId': cash_request.get('agentId'), 'amount': cash_request.get('amount'),
}
ck('an eligible cash-agent withdrawal creates a pending, source-reserved payout',
   s == 200 and cash_payout.get('status') == 'PENDING' and cash_payout.get('agentId') == 'AGT-POLICY-A',
   f'{s} {cash_payout.get("id", "")}', 'CRITICAL', 'A valid source-backed cash withdrawal could not be created.')
s, cash_over_reserved = req('/api/user/send-to-agent', {
    'agentId': 'AGT-POLICY-A', 'amount': 6, 'currency': 'USD', 'idempotencyKey': 'cash-reserve-' + TAG,
}, token=UTOK)
ck('a pending cash payout reserves its source allowance',
   s == 400 and 'remaining withdrawal of $5.00' in str(cash_over_reserved.get('error', '')),
   f'{s} {cash_over_reserved.get("error")}', 'CRITICAL', 'Pending cash payouts do not reserve source capacity.')

s, lowered_while_pending = req(cash_controls_path, {
    **base_cash_controls, 'agentCapOverridesUsd': {'AGT-POLICY-A': 12},
}, token=ADMIN_TOKEN)
s, pending_cap_view = req(cash_controls_path, token=ADMIN_TOKEN)
pending_cap_a = next((a for a in (pending_cap_view.get('cashAgents') or []) if a.get('id') == 'AGT-POLICY-A'), {})
ck('Admin remaining AGT allowance subtracts an existing pending payout after lowering the cap',
   s == 200 and abs(float(pending_cap_a.get('sourceDepositedUsd') or 0) - 15) < 1e-6
   and abs(float(pending_cap_a.get('sourceReservedUsd') or 0) - 10) < 1e-6
   and abs(float(pending_cap_a.get('sourceAvailableUsd') or 0) - 2) < 1e-6,
   f'{s} credited={pending_cap_a.get("sourceDepositedUsd")} reserved={pending_cap_a.get("sourceReservedUsd")} remaining={pending_cap_a.get("sourceAvailableUsd")}',
   'CRITICAL', 'The per-user AGT allowance does not include an existing pending source reservation.')
s, pending_cap_over = req('/api/user/send-to-agent', {
    'agentId': 'AGT-POLICY-A', 'amount': 3, 'currency': 'USD', 'idempotencyKey': 'cash-pending-cap-over-' + TAG,
}, token=UTOK)
ck('the lowered per-user cap is enforced after pending payout reservations',
   s == 400 and 'remaining withdrawal of $2.00' in str(pending_cap_over.get('error', '')),
   f'{s} {pending_cap_over.get("error")}', 'CRITICAL', 'Pending reservations were not subtracted from an Admin-adjusted AGT cap.')
req(cash_controls_path, {**base_cash_controls, 'agentCapOverridesUsd': {}}, token=ADMIN_TOKEN)

cash_before_edit = balance(UID, ADMIN_TOKEN)
s, cash_edited = req('/api/admin/payment-requests/withdraw', {
    'id': cash_payout.get('id'), 'agentId': 'AGT-POLICY-B', 'amountUsd': 8,
}, token=ADMIN_TOKEN, method='PATCH')
ck('an admin can reassign a pending cash withdrawal and reconcile its amount',
   s == 200 and (cash_edited.get('request') or {}).get('agentId') == 'AGT-POLICY-B'
   and abs(float((cash_edited.get('request') or {}).get('amount') or 0) - 8) < 1e-6
   and abs((balance(UID, ADMIN_TOKEN) or 0) - ((cash_before_edit or 0) + 2)) < 1e-6,
   f'{s} agent={(cash_edited.get("request") or {}).get("agentId")} amount={(cash_edited.get("request") or {}).get("amount")} balance={balance(UID, ADMIN_TOKEN)}',
   'CRITICAL', 'Cash withdrawal admin edits did not reconcile source reservation and user balance.')
s, post_edit_agents = req('/api/agents', token=UTOK)
post_edit_caps = {a.get('id'): a.get('sourceAvailableUsd') for a in post_edit_agents.get('agents', [])}
ck('cash source reservation follows the admin-selected agent',
   s == 200 and post_edit_caps.get('AGT-POLICY-A') == 15 and post_edit_caps.get('AGT-POLICY-B') == 12,
   str(post_edit_caps), 'HIGH', 'Editing the cash payout did not move its reservation to the selected agent.')

fixed_controls_path = f'/api/admin/users/{UID}/withdrawal-controls'
s, preferred_saved = req(fixed_controls_path, {
    'hiddenMethodIds': [], 'methodCapOverridesUsd': {}, 'preferredCashAgentId': 'AGT-POLICY-A', 'fixedCashAgentId': '',
}, token=ADMIN_TOKEN)
s, preferred_agent_list = req('/api/agents', token=UTOK)
ck('a suggested AGT is preselected without restricting the user’s choice',
   s == 200 and preferred_agent_list.get('preferredCashAgentId') == 'AGT-POLICY-A'
   and not preferred_agent_list.get('fixedCashAgentId'),
   f'{s} preferred={preferred_agent_list.get("preferredCashAgentId")} fixed={preferred_agent_list.get("fixedCashAgentId")}',
   'HIGH', 'The Cash Agent preference was not separated from a mandatory agent.')

s, fixed_saved = req(fixed_controls_path, {
    'hiddenMethodIds': [], 'methodCapOverridesUsd': {}, 'preferredCashAgentId': 'AGT-POLICY-A', 'fixedCashAgentId': 'AGT-POLICY-A',
}, token=ADMIN_TOKEN)
s, fixed_agent_list = req('/api/agents', token=UTOK)
fixed_ids = {a.get('id') for a in (fixed_agent_list.get('agents') or [])}
ck('Admin can force a future Cash Agent payout to one AGT without changing source data',
   s == 200 and fixed_agent_list.get('fixedCashAgentId') == 'AGT-POLICY-A'
   and 'AGT-POLICY-A' in fixed_ids and 'AGT-POLICY-B' in fixed_ids,
   f'{s} fixed={fixed_agent_list.get("fixedCashAgentId")} listed={sorted(fixed_ids)}',
   'HIGH', 'The AGT future-handler selection is not returned separately from source options.')
s, fixed_mismatch = req('/api/user/send-to-agent', {
    'agentId': 'AGT-POLICY-B', 'amount': 1, 'currency': 'USD', 'idempotencyKey': 'fixed-agent-mismatch-' + TAG,
}, token=UTOK)
ck('a fixed AGT is mandatory on future Cash Agent withdrawals',
   s == 403 and 'must be handled by cash agent AGT-POLICY-A' in str(fixed_mismatch.get('error', '')),
   f'{s} {fixed_mismatch.get("error")}', 'CRITICAL', 'A user can bypass the per-user fixed Cash Agent.')
current_pending = next((p for p in db_read().get('agentPayouts', []) if p.get('id') == cash_payout.get('id')), {})
ck('changing the future fixed AGT does not reassign an existing pending request',
   current_pending.get('status') == 'PENDING' and current_pending.get('agentId') == 'AGT-POLICY-B',
   f'{current_pending.get("status")} {current_pending.get("agentId")}', 'HIGH', 'The new fixed-agent setting changed an existing request.')
req(fixed_controls_path, {'hiddenMethodIds': [], 'methodCapOverridesUsd': {}, 'preferredCashAgentId': '', 'fixedCashAgentId': ''}, token=ADMIN_TOKEN)

# Seed only the local test user's future-only earned source growth to verify that
# Admin and user endpoints expose/enforce the increased lifetime caps.
data = db_read()
growth_user = next((u for u in data.get('users', []) if str(u.get('id')) == UID), None)
if growth_user:
    growth_user['withdrawalSourceProfitGrowthUsd'] = {
        'methods': {'PM-TESTWALLET': 40},
        'agents': {'AGT-POLICY-A': 5, 'AGT-POLICY-B': 10},
    }
db_write(data)
s, grown_controls = req(cash_controls_path, token=ADMIN_TOKEN)
grown_method = next((m for m in (grown_controls.get('methods') or []) if m.get('id') == 'PM-TESTWALLET'), {})
grown_agents = {a.get('id'): a for a in (grown_controls.get('cashAgents') or [])}
ck('Admin shows new lifetime-cap growth for a credited payment method and AGT source',
   s == 200 and abs(float(grown_method.get('creditedUsd') or 0) - 30) < 1e-6
   and abs(float(grown_method.get('profitGrowthUsd') or 0) - 40) < 1e-6
   and abs(float(grown_method.get('lifetimeCapUsd') or 0) - 70) < 1e-6
   and abs(float((grown_agents.get('AGT-POLICY-A') or {}).get('sourceProfitGrowthUsd') or 0) - 5) < 1e-6
   and abs(float((grown_agents.get('AGT-POLICY-A') or {}).get('sourceLifetimeCapUsd') or 0) - 20) < 1e-6,
   f'{s} method={grown_method} AGT-A={grown_agents.get("AGT-POLICY-A")}', 'CRITICAL', 'The Admin panel does not reflect earned-profit source-cap growth.')
s, grown_catalog = req('/api/payment/methods?mode=withdraw', token=UTOK)
grown_method_user = next((m for m in (grown_catalog.get('methods') or []) if m.get('id') == 'PM-TESTWALLET'), {})
grown_method_policy = grown_method_user.get('sourcePolicy') or {}
ck('the user method catalogue receives the expanded profit-grown source cap',
   s == 200 and abs(float(grown_method_policy.get('methodProfitGrowthUsd') or 0) - 40) < 1e-6
   and abs(float(grown_method_policy.get('methodLifetimeCapUsd') or 0) - 70) < 1e-6,
   f'{s} {grown_method_policy}', 'HIGH', 'The user withdrawal view does not receive the expanded method source cap.')
s, profile = req(f'/api/users/{UID}', token=UTOK)
ck('server-calculated source-profit growth is not exposed in the public user profile',
   s == 200 and 'withdrawalSourceProfitGrowthUsd' not in (profile.get('user') or {}),
   f'{s} keys={sorted((profile.get("user") or {}).keys())}', 'CRITICAL', 'Private source-growth accounting leaked through the profile API.')
s, grown_agent_list = req('/api/agents', token=UTOK)
grown_agent_a = next((a for a in (grown_agent_list.get('agents') or []) if a.get('id') == 'AGT-POLICY-A'), {})
ck('the user cash-out picker receives source-profit growth and the expanded allowance',
   s == 200 and abs(float(grown_agent_a.get('sourceProfitGrowthUsd') or 0) - 5) < 1e-6
   and abs(float(grown_agent_a.get('sourceAvailableUsd') or 0) - 20) < 1e-6,
   f'{s} {grown_agent_a}', 'HIGH', 'The user-side AGT source allowance did not include accrued boost profit.')
s, grown_cap_over = req('/api/user/send-to-agent', {
    'agentId': 'AGT-POLICY-A', 'amount': 21, 'currency': 'USD', 'idempotencyKey': 'cash-growth-over-' + TAG,
}, token=UTOK)
ck('cash payout enforcement applies the profit-grown lifetime cap',
   s == 400 and 'remaining withdrawal of $20.00' in str(grown_cap_over.get('error', '')),
   f'{s} {grown_cap_over.get("error")}', 'CRITICAL', 'A cash payout bypassed the expanded source cap.')
method_remaining = float(grown_method.get('effectiveAvailableUsd') or 0)
s, grown_method_over = req('/api/user/withdraw-request', {
    'methodId': 'PM-TESTWALLET', 'amount': method_remaining + 1,
    'destination': {'accountName': 'Test Holder', 'accountNumber': '01800000000'},
}, token=UTOK)
ck('payment-method withdrawal enforcement applies profit-grown lifetime capacity',
   s == 400 and f'remaining withdrawal of ${method_remaining:.2f}' in str(grown_method_over.get('error', '')),
   f'{s} {grown_method_over.get("error")}', 'CRITICAL', 'A method withdrawal bypassed the expanded source cap.')

# ── 5. admin switches ────────────────────────────────────────────────────────
section('5. admin switches')
s, j = req('/api/admin/payment-methods', {'id': 'PM-TESTWALLET', 'enabled': False}, token=ADMIN_TOKEN)
s, j = req('/api/payment/methods?mode=deposit', token=UTOK)
ck('disabling a method removes it from the user catalogue', 'PM-TESTWALLET' not in {m['id'] for m in (j.get('methods') or [])},
   f'{s}', 'HIGH', 'A disabled method is still offered.')

s, j = req('/api/admin/payment-methods', {'id': 'PM-TESTWALLET', 'enabled': True, 'userDeposit': False}, token=ADMIN_TOKEN)
s, j = req('/api/payment/methods?mode=deposit', token=UTOK)
ck('closing user deposits hides it from the deposit tab only',
   'PM-TESTWALLET' not in {m['id'] for m in (j.get('methods') or [])}, f'{s}', 'HIGH',
   'The user-deposit switch is ignored.')
s, j = req('/api/payment/methods?mode=withdraw', token=UTOK)
ck('the same method is still open for withdrawals', 'PM-TESTWALLET' in {m['id'] for m in (j.get('methods') or [])},
   f'{s}', 'HIGH', 'The switches are not independent.')

s, j = req('/api/admin/payment-methods', {'id': 'PM-TESTWALLET', 'maintenance': True, 'maintenanceMessage': 'Back in 10 minutes'}, token=ADMIN_TOKEN)
s, j = req('/api/payment/methods?mode=withdraw', token=UTOK)
ck('maintenance mode hides the method', 'PM-TESTWALLET' not in {m['id'] for m in (j.get('methods') or [])}, f'{s}', 'HIGH',
   'Maintenance mode does nothing.')

s, j = req('/api/admin/payment-methods', {'id': 'PM-TESTWALLET', 'maintenance': False, 'userDeposit': True}, token=ADMIN_TOKEN)
s, j = req('/api/admin/payment-methods', {'id': 'PM-TESTWALLET', 'minWithdraw': 50, 'maxWithdraw': 40}, token=ADMIN_TOKEN)
ck('impossible limits are rejected', s == 400, f'{s} {j.get("error")}', 'HIGH', 'A minimum above the maximum is accepted.')

s, j = req('/api/admin/payment-methods', {'id': 'PM-TESTWALLET', 'recommended': True, 'recommendedOrder': 1}, token=ADMIN_TOKEN)
s, j = req('/api/payment/methods?mode=deposit', token=UTOK)
row = next((m for m in (j.get('methods') or []) if m['id'] == 'PM-TESTWALLET'), {})
ck('marking a method recommended is reflected in the catalogue', row.get('recommended') is True, f'{s}', 'HIGH',
   'The recommended flag does not persist.')

s, j = req('/api/admin/payment-methods', {'id': 'PM-TESTWALLET', 'enabled': False}, token=ADMIN_TOKEN)
s, j = req('/api/admin/payment-methods/delete', {'id': 'PM-NOACCT'}, token=ADMIN_TOKEN)
s, j = req('/api/admin/payment-methods/delete', {'id': 'PM-USDONLY'}, token=ADMIN_TOKEN)
ck('an admin can delete an unused method', s == 200, f'{s} {j.get("error")}', 'MEDIUM', 'Methods cannot be removed.')
s, j = req('/api/admin/payment-methods', token=UTOK)
ck('a normal user cannot read the admin catalogue', s in (401, 403), f'{s}', 'CRITICAL', 'Admin data is exposed.')

print(f'\nRESULT {PASS} pass / {FAIL} fail')
if FAILURES:
    print('\nFailures:')
    for sev, name, why in FAILURES:
        print(f'  [{sev}] {name}\n          {why}')
    sys.exit(1)
print('\nNo problems found.')
