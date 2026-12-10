/**
 * Authoritative Keyword Registry matching Night_Watch_Rule_Language.pdf §2.
 */

export const BUILT_IN_FACTS = new Set<string>([
  'account.balance',
  'txn.hour',
  'txn.geo_is_home',
  'txn.amount_pct_of_monthly_avg',
  'counterparty.is_new',
  'counterparty.first_seen_days',
  'counterparty.confirmed_fraud',
  'counterparty.mins_since_beneficiary_add',
]);

/**
 * All 49 f.* sliding-window features defined in the Keyword Table (39 rows with {N} expanded).
 */
export const FEATURE_KEYWORDS = new Set<string>([
  'f.agents_90m',
  'f.bills_20m',
  'f.card_30m',
  'f.card_cnt_5m',
  'f.card_count_10m',
  'f.card_max_120m',
  'f.card_max_30m',
  'f.card_txn_15m',
  'f.cash_count_60m',
  'f.cash_max_45m',
  'f.cashouts_10m',
  'f.cp_senders_30m',
  'f.cust_amt_60m',
  'f.dev_big_60m',
  'f.dev_fail_30m',
  'f.dev_people_60m',
  'f.devices_60m',
  'f.failed_25m',
  'f.failed_logins_20m',
  'f.failed_logins_30m',
  'f.failed_logins_45m',
  'f.failed_logins_60m',
  'f.last_memo',
  'f.last_out_memo',
  'f.last_reset_method',
  'f.mins_since_device_change',
  'f.mins_since_fail',
  'f.mins_since_login',
  'f.mins_since_out',
  'f.mins_since_reset',
  'f.mins_since_sim_swap',
  'f.new_device',
  'f.out_cnt_60m',
  'f.out_count_10m',
  'f.out_count_15m',
  'f.out_count_20m',
  'f.out_count_25m',
  'f.out_count_30m',
  'f.out_new_sum_90m',
  'f.out_sum_30m_inc',
  'f.out_sum_15m',
  'f.out_sum_30m',
  'f.out_sum_60m',
  'f.out_sum_90m',
  'f.payers_60m',
  'f.senders_15m',
  'f.senders_to_cp_60m',
  'f.small_card_10m',
  'f.tr_max_60m',
]);

/**
 * The 6 features where the current event also counts if it qualifies.
 */
export const INCLUSIVE_FEATURES = new Set<string>([
  'f.agents_90m',
  'f.card_max_120m',
  'f.cp_senders_30m',
  'f.out_sum_30m_inc',
  'f.senders_15m',
  'f.senders_to_cp_60m',
]);

export function isProjectableFact(factName: string): boolean {
  return BUILT_IN_FACTS.has(factName) || FEATURE_KEYWORDS.has(factName);
}
