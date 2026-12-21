// Shown on the admin dashboard and the print orders page when something other than this live site wrote test print
// orders or payments to the production database (lib/pod/fulfillment.ts otherEnvironmentActivity).
export type OtherEnvironmentActivity = { testPrintOrders: number; testPayments: number; lastSeenAt: string; days: number };

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

export function OtherEnvironmentAlert({ activity, className = "mt-6" }: { activity?: OtherEnvironmentActivity | null; className?: string }) {
  if (!activity) return null;
  const what = [
    activity.testPrintOrders ? count(activity.testPrintOrders, "test print order", "test print orders") : null,
    activity.testPayments ? count(activity.testPayments, "payment not taken by the live shop", "payments not taken by the live shop") : null,
  ].filter(Boolean).join(" and ");
  return <section role="alert" className={`${className} rounded-2xl border border-[#f0d9a8] bg-[#fff6e0] p-5 sm:p-6`}>
    <h2 className="text-lg font-black text-[#8a5a00]">Another environment is using the production database</h2>
    <p className="mt-1 text-sm text-[#59627b]">In the last {activity.days} days, {what} {activity.testPrintOrders + activity.testPayments === 1 ? "was" : "were"} written by something other than this live site, most recently on {new Date(activity.lastSeenAt).toLocaleString()}. The live site never does this. It is an old Vercel deployment, a preview or a local server that has the production DATABASE_URL, and it can hold paid orders as test drafts. Find it and stop it.</p>
  </section>;
}
