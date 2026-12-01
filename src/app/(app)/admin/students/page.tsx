import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { Profile } from "@/types";
import StudentsTable from "@/components/students/StudentsTable";

export const dynamic = "force-dynamic";

// Same effective-end-date logic as StudentsTable.trialInfo and
// TrialExpirationPrompt: trial_ends_at + trial_extended_days.
function trialStillRunning(s: Profile): boolean {
  if (!s.trial_ends_at) return false;
  const end = new Date(s.trial_ends_at);
  end.setDate(end.getDate() + (s.trial_extended_days || 0));
  return end.getTime() > Date.now();
}

export default async function StudentsPage() {
  const supabase = createServiceRoleClient();

  const [{ data: students, error }, { data: sessions, error: sessionsError }] =
    await Promise.all([
      supabase
        .from("profiles")
        .select(
          `
      *,
      user_stats_cache(*)
    `,
        )
        .eq("role", "student")
        .order("created_at", { ascending: false }),
      supabase.from("exam_sessions").select("user_id, status"),
    ]);

  if (error) console.error("Students query error:", error);
  if (sessionsError) console.error("Sessions query error:", sessionsError);

  // user_stats_cache.total_sessions only counts *completed* sessions (by
  // design — avg/best score can only be computed from a finished, scored
  // session). That undercounts real engagement: a student who started 5
  // sessions but only finished 1 looks like "1 session" in the stats cache.
  // Build an attempts map (all statuses) here so the admin UI can show both.
  const attemptsByUser = new Map<string, { total: number; completed: number }>();
  for (const s of sessions || []) {
    const entry = attemptsByUser.get(s.user_id) || { total: 0, completed: 0 };
    entry.total += 1;
    if (s.status === "completed") entry.completed += 1;
    attemptsByUser.set(s.user_id, entry);
  }

  const studentsWithAttempts = (students || []).map((s) => ({
    ...s,
    attempts: attemptsByUser.get(s.id) || { total: 0, completed: 0 },
  }));

  const activeSince = Date.now() - 5 * 60_000;
  const activeNowCount = studentsWithAttempts.filter(
    (s) => s.last_active_at && new Date(s.last_active_at).getTime() >= activeSince,
  ).length;

  // ---- Summary counts ----
  // Active   = paying subscriber (subscription_status = 'active')
  // In trial = not paying, trial end date (incl. extensions) still in the future
  // Expired  = everyone else (trial ended, never paid / lapsed)
  const registeredCount = studentsWithAttempts.length;
  const activeCount = studentsWithAttempts.filter(
    (s) => s.subscription_status === "active",
  ).length;
  const trialCount = studentsWithAttempts.filter(
    (s) => s.subscription_status !== "active" && trialStillRunning(s),
  ).length;
  const expiredCount = registeredCount - activeCount - trialCount;

  const stats = [
    { label: "Registered", value: registeredCount, color: "text-[#1B2A4A] dark:text-[#e2e8f0]" },
    { label: "Active (paid)", value: activeCount, color: "text-green-600 dark:text-green-400" },
    { label: "In Trial", value: trialCount, color: "text-blue-600 dark:text-blue-400" },
    { label: "Trial Expired", value: expiredCount, color: "text-red-600 dark:text-red-400" },
  ];

  return (
    <div className='p-8 max-w-6xl mx-auto'>
      <div className='mb-6'>
        <h1 className='text-2xl font-bold text-[#1B2A4A] dark:text-[#e2e8f0]'>Students</h1>
        <p className='text-gray-500 dark:text-gray-400 text-sm mt-0.5'>
          {registeredCount} registered students
          {activeNowCount > 0 && (
            <span className='text-green-600 dark:text-green-400 font-semibold'>
              {" "}
              · {activeNowCount} online now
            </span>
          )}
        </p>
      </div>

      <div className='grid grid-cols-2 md:grid-cols-4 gap-4 mb-6'>
        {stats.map((stat) => (
          <div
            key={stat.label}
            className='rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#1e293b] px-5 py-4'
          >
            <div className='text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400'>
              {stat.label}
            </div>
            <div className={`text-3xl font-bold mt-1 ${stat.color}`}>{stat.value}</div>
            {registeredCount > 0 && stat.label !== "Registered" && (
              <div className='text-xs text-gray-400 dark:text-gray-500 mt-0.5'>
                {Math.round((stat.value / registeredCount) * 100)}% of total
              </div>
            )}
          </div>
        ))}
      </div>

      <StudentsTable students={studentsWithAttempts} />
    </div>
  );
}
