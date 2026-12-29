-- «مهام تُقاس تلقائيًا»: a task may carry a goal counted from the rep's done visits between metric_from and due_date
-- (lib/task-measure). Each assignee has the full target. An ordinary task keeps metric NULL and nothing about it changes.
ALTER TABLE tasks
  ADD COLUMN metric text CHECK (metric IN ('visits','doctors','new_doctors','product')),
  ADD COLUMN metric_target integer CHECK (metric_target BETWEEN 1 AND 1000),
  ADD COLUMN metric_from date,
  ADD COLUMN metric_class text CHECK (metric_class IN ('A','B','C')),
  ADD COLUMN metric_product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  ADD CONSTRAINT tasks_metric_complete CHECK (metric IS NULL OR (metric_target IS NOT NULL AND metric_from IS NOT NULL AND due_date IS NOT NULL AND due_date >= metric_from));
CREATE INDEX tasks_metric_idx ON tasks(due_date) WHERE metric IS NOT NULL;
