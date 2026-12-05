import { describe, it, expect } from 'vitest';
import { Client } from 'pg';
import { ACTION_CENTER_SQL, actionCenterValues, ACTION_CARDS } from '@/lib/admin-action-center';
import { HR_KINDS } from '@/lib/hr';

// Run DB integration via builder with PGHOST/PGUSER/PGPASSWORD/PGDATABASE (or DATABASE_URL).
// Plain unit-test runs without a configured DB explicitly skip this integration test.
describe.skipIf(!process.env.PGHOST && !process.env.DATABASE_URL)('admin action center query', () => {
  it('counts exact workflow states, excludes terminal/archived/null/today tasks, keeps full counts separate from queue limits', async () => {
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      await db.query('BEGIN');
      // Temporary tables shadow production tables on this connection only. No production writes.
      await db.query(`CREATE TEMP TABLE plans(id text,user_id text,status text,created_at timestamptz,period_start date,period_end date) ON COMMIT DROP;
        CREATE TEMP TABLE users(id text,name text,active boolean) ON COMMIT DROP;
        CREATE TEMP TABLE doctors(id text,name text,clinic_name text,status text) ON COMMIT DROP;
        CREATE TEMP TABLE visits(id text,doctor_id text,sales_rep_id text,visited_at timestamptz,status text,follow_up_at date,follow_up_note text,follow_up_done_at timestamptz) ON COMMIT DROP;
        CREATE TEMP TABLE doctor_followups(id text,doctor_id text,sales_rep_id text,title text,note text,due_at date,status text,created_at timestamptz,completed_at timestamptz) ON COMMIT DROP;
        CREATE TEMP TABLE doctor_requests(id text,requester_id text,status text,kind text,payload jsonb,created_at timestamptz) ON COMMIT DROP;
        CREATE TEMP TABLE service_requests(id text,requester_id text,status text,title text,created_at timestamptz,kind text) ON COMMIT DROP;
        CREATE TEMP TABLE tasks(id text,title text,status text,archived boolean,due_date date,created_at timestamptz) ON COMMIT DROP;
        INSERT INTO users VALUES ('rep','مندوب',true),('gone','مندوب سابق',false);
        INSERT INTO doctors VALUES ('d1','طبيب 1','عيادة','active'),('d2','طبيب 2','','active'),('d3','طبيب مؤرشف','','inactive');
        INSERT INTO plans SELECT n::text,'rep','pending',now()-n*interval '1 minute',current_date,current_date FROM generate_series(1,12) n;
        INSERT INTO plans SELECT status,'rep',status,now(),current_date,current_date FROM unnest(ARRAY['draft','approved','rejected','needs_revision']) status;
        INSERT INTO doctor_requests SELECT status,'rep',status,'create','{"name":"طبيب"}',now() FROM unnest(ARRAY['pending','approved','rejected']) status;
        INSERT INTO service_requests SELECT status,'rep',status,status,now(),'general' FROM unnest(ARRAY['pending','in_progress','completed','rejected','cancelled']) status;
        INSERT INTO service_requests VALUES ('hr-leave','rep','pending','إجازة سنوية',now(),'leave');
        INSERT INTO tasks SELECT status,status,status,false,(now() AT TIME ZONE 'Asia/Riyadh')::date-1,now() FROM unnest(ARRAY['pending','in_progress','completed','failed']) status;
        INSERT INTO tasks VALUES ('archive','archived','pending',true,(now() AT TIME ZONE 'Asia/Riyadh')::date-1,now()),('null','no due','pending',false,null,now()),('today','today','pending',false,(now() AT TIME ZONE 'Asia/Riyadh')::date,now());
        -- visit follow-ups: open+overdue (counts), done (075), closed by a later completed visit, due today, cancelled, archived doctor, inactive rep
        INSERT INTO visits VALUES
          ('v-open','d1','rep',now()-interval '10 days','follow_up',(now() AT TIME ZONE 'Asia/Riyadh')::date-3,'',null),
          ('v-done','d2','rep',now()-interval '10 days','completed',(now() AT TIME ZONE 'Asia/Riyadh')::date-3,'',now()),
          ('v-closed','d2','rep',now()-interval '9 days','completed',(now() AT TIME ZONE 'Asia/Riyadh')::date-3,'',null),
          ('v-later','d2','rep',now()-interval '2 days','completed',null,'',null),
          ('v-today','d2','rep',now()-interval '1 day','completed',(now() AT TIME ZONE 'Asia/Riyadh')::date,'',null),
          ('v-cancel','d1','rep',now()-interval '20 days','cancelled',(now() AT TIME ZONE 'Asia/Riyadh')::date-3,'',null),
          ('v-arch','d3','rep',now()-interval '10 days','completed',(now() AT TIME ZONE 'Asia/Riyadh')::date-3,'',null),
          ('v-gone','d1','gone',now()-interval '10 days','completed',(now() AT TIME ZONE 'Asia/Riyadh')::date-3,'',null);
        INSERT INTO doctor_followups VALUES
          ('f-open','d2','rep','اتصال','',(now() AT TIME ZONE 'Asia/Riyadh')::date-1,'open',now(),null),
          ('f-done','d2','rep','اتصال','',(now() AT TIME ZONE 'Asia/Riyadh')::date-1,'completed',now(),now()),
          ('f-future','d2','rep','اتصال','',(now() AT TIME ZONE 'Asia/Riyadh')::date+1,'open',now(),null);`);
      const {rows:[row]} = await db.query(ACTION_CENTER_SQL, actionCenterValues());
      expect(row.counts).toEqual({pendingPlans:12,pendingDoctorRequests:1,activeServiceRequests:3,overdueTasks:2,overdueFollowups:2});
      // the sales manager never sees HR requests (count or title)
      const {rows:[mgr]} = await db.query(ACTION_CENTER_SQL, actionCenterValues(HR_KINDS));
      expect(mgr.counts.activeServiceRequests).toBe(2);
      const wide = actionCenterValues(HR_KINDS); wide[1] = 100; // the whole queue, not just the latest six
      const {rows:[all]} = await db.query(ACTION_CENTER_SQL, wide);
      expect(all.queue.some((item:{id:string})=>item.id==='hr-leave')).toBe(false);
      expect(row.queue).toHaveLength(6);
      expect(row.riyadh_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(row.queue.every((item:{kind:string})=>ACTION_CARDS.some(card=>card.key===item.kind))).toBe(true);
      expect(ACTION_CARDS.map(card=>card.href)).toEqual(['/plans','/admin/requests','/admin/requests','/tasks?view=full','/doctors']);
      expect(ACTION_CARDS.map(card=>card.key)).toEqual(['pendingPlans','pendingDoctorRequests','activeServiceRequests','overdueTasks','overdueFollowups']);
      await db.query('ROLLBACK');
    } finally { await db.end(); }
  });
});
