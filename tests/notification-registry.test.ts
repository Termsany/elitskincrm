import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACTION_KINDS, DAILY_KINDS, kindDef, NOTIFICATION_KINDS, notificationHref } from "@/lib/notifications/registry";
import { notifySql } from "@/lib/notifications/notify";

const ROOT = path.resolve(__dirname, "..");
const ICONS = readFileSync(path.join(ROOT, "src/components/Icon.tsx"), "utf8");
const files = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = path.join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : []; });

describe("notification registry", () => {
  it("every kind has an Arabic title, a known icon and a link inside the app", () => {
    for (const k of NOTIFICATION_KINDS) {
      const d = kindDef(k);
      expect(d.title, k).toMatch(/^[؀-ۿ\s]+$/);
      expect(ICONS, `${k} icon ${d.icon}`).toMatch(new RegExp(`\\b${d.icon}\\b`));
      expect(d.link({ kind: k }), k).toMatch(/^\/(?!\/)/);
    }
  });

  it("drops the kinds that are never created", () => {
    for (const dead of ["plan_revision", "plan_behind", "plan_review", "finance_brief", "expense", "service_request", "task_completed", "library_file"])
      expect(NOTIFICATION_KINDS).not.toContain(dead);
  });

  it("summaries are normal-priority updates; approvals wait in «تحتاج إجراءك»", () => {
    for (const k of ["morning_summary", "smart_daily", "week_wrap", "report_week", "report_month", "monthly_report", "completed"]) {
      expect(kindDef(k).priority, k).toBe("normal");
      expect(kindDef(k).group, k).toBe("update");
    }
    expect(ACTION_KINDS).toEqual(expect.arrayContaining(["plan_pending", "expense_pending", "order_pending", "service_request_created", "sign_request", "password_reset_request"]));
    expect(ACTION_KINDS).not.toContain("order_approved");
  });

  it("money, HR and sales figures never reach the lock screen", () => {
    for (const k of ["expense_pending", "expense_rejected", "password_reset_request", "service_request_created", "service_request_updated", "sales_pace", "morning_summary", "report_drop", "report_alert"])
      expect(kindDef(k).push, k).toBe("title");
  });

  it("the daily kinds are exactly the ones of the unique index (its latest definition, migration 092)", () => {
    const latest = readdirSync(path.join(ROOT, "migrations")).filter(f => f.endsWith(".sql")).sort()
      .filter(f => /CREATE UNIQUE INDEX[^;]*task_notifications_daily_job_unique/.test(readFileSync(path.join(ROOT, "migrations", f), "utf8"))).pop()!;
    expect(latest).toBe("092_exec_monthly_report.sql");
    const sql = readFileSync(path.join(ROOT, "migrations", latest), "utf8");
    const list = sql.match(/task_notifications_daily_job_unique[\s\S]*?kind IN \(([^)]*)\)/)![1].match(/'([a-z_]+)'/g)!.map(x => x.replace(/'/g, ""));
    expect([...DAILY_KINDS].sort()).toEqual(list.sort());
  });

  it("is the only writer of task_notifications in the app", () => {
    const writers = files(path.join(ROOT, "src")).filter(f => /INSERT INTO task_notifications/.test(readFileSync(f, "utf8"))).map(f => path.relative(ROOT, f));
    expect(writers).toEqual(["src/lib/notifications/notify.ts"]);
    expect(files(path.join(ROOT, "src")).some(f => /INSERT INTO notifications\b/.test(readFileSync(f, "utf8")))).toBe(false);
  });
});

describe("notification links", () => {
  it("keeps a safe in-app link, never an external one", () => {
    expect(notificationHref({ kind: "service_request_updated", action_url: "/requests?request=r1" }, "sales_rep")).toBe("/requests?request=r1");
    expect(notificationHref({ kind: "service_request_updated", action_url: "https://evil.example" }, "sales_rep")).toBe("/requests");
    expect(notificationHref({ kind: "service_request_updated", action_url: "/visits/log?repId=r1" }, "sales_rep")).toBe("/requests");
    expect(notificationHref({ kind: "service_request_updated", action_url: "/admin/rep/r1" }, "sales_rep")).toBe("/requests");
    expect(notificationHref({ kind: "service_request_created", action_url: "//evil.example" }, "admin")).toBe("/admin/requests");
    expect(notificationHref({ kind: "morning_summary", action_url: "/\\evil.example" }, "admin")).toBe("/admin");
    expect(notificationHref({ kind: "report_alert", action_url: "/doctors/abc" }, "admin")).toBe("/doctors/abc");
  });

  it("opens the task itself instead of the /tasks redirect", () => {
    expect(notificationHref({ kind: "assigned", task_id: "t1" }, "sales_rep")).toBe("/tasks?view=full&task=t1");
    expect(notificationHref({ kind: "overdue", task_id: "t1", action_url: "/tasks" }, "sales_rep")).toBe("/tasks?view=full&task=t1");
  });

  it("sends each kind to where it is handled", () => {
    expect(notificationHref({ kind: "plan_approved", plan_id: "p1" }, "sales_rep")).toBe("/plans?planId=p1");
    expect(notificationHref({ kind: "order_pending" }, "admin")).toBe("/admin");
    expect(notificationHref({ kind: "order_rejected" }, "sales_rep")).toBe("/visits");
    expect(notificationHref({ kind: "collaboration_request" }, "sales_rep")).toBe("/calendar");
    expect(notificationHref({ kind: "calendar_15m" }, "sales_rep")).toBe("/calendar");
    expect(notificationHref({ kind: "doctor_request_rejected" }, "sales_rep")).toBe("/doctors?tab=requests");
    expect(notificationHref({ kind: "expense_pending" }, "admin")).toBe("/expenses?tab=review");
    expect(notificationHref({ kind: "visit_weekly_report", entity_id: "f1" }, "admin")).toBe("/library?file=f1");
    expect(notificationHref({ kind: "retired_kind" }, "sales_rep")).toBe("/");
  });
});

describe("notify() SQL", () => {
  it("writes for active users only, skips the actor, and dedupes through the unique indexes", () => {
    const sql = notifySql({ kind: "assigned", to: ["u1"] });
    expect(sql).toContain("WHERE u.active AND u.id = ANY($1::uuid[])");
    expect(sql).toContain("u.id <> $12::uuid");
    expect(sql).toContain("ON CONFLICT DO NOTHING");
    expect(notifySql({ kind: "expense_pending", to: { group: "admins" } })).toContain("u.role::text = ANY($1::text[])");
  });
  it("refreshes only daily kinds and the overdue notice", () => {
    expect(notifySql({ kind: "morning_summary", to: "u", refresh: true })).toMatch(/ON CONFLICT \(user_id, kind, notification_date\)[\s\S]*DO UPDATE SET message=EXCLUDED.message[\s\S]*pushed_at=NULL/);
    expect(notifySql({ kind: "overdue", to: "u", refresh: true })).toContain("ON CONFLICT (user_id, task_id) WHERE kind = 'overdue'");
    expect(() => notifySql({ kind: "plan_pending", to: "u", refresh: true })).toThrow("cannot be refreshed");
  });
});
