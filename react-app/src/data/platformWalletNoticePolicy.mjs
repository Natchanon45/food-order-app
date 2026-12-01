// Read-only projection of existing committed top-up records.
export function walletNoticeKind(item, todayKey, dateKey) {
  const status = String(item?.status || "").toLowerCase();
  if (status === "pending") return "pending";
  if (!todayKey) return "";
  const reviewedToday = dateKey(item?.reviewedAt) === todayKey;
  const autoApproved = status === "approved" &&
    String(item?.verificationProvider || "").toLowerCase() === "slip2go" &&
    String(item?.verificationStatus || "").toLowerCase() === "matched";
  if (autoApproved && (reviewedToday || dateKey(item?.submittedAt) === todayKey))
    return "autoApprovedToday";
  if (status === "approved" && reviewedToday && item?.walletTransactionId)
    return "approvedToday";
  if (status === "rejected" && reviewedToday) return "rejectedToday";
  return "";
}
