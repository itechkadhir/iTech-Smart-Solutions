CREATE TABLE tc_reminder (
  workspace VARBINARY(128) NOT NULL,
  member_ref VARBINARY(128) NOT NULL,
  task_id VARCHAR(80) NOT NULL,
  reminder_date DATE NOT NULL,
  minute SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (workspace,member_ref,task_id),
  CONSTRAINT tc_reminder_task FOREIGN KEY (workspace,member_ref,task_id)
    REFERENCES tc_tasks (workspace,member_ref,id),
  CONSTRAINT tc_reminder_day CHECK (reminder_date BETWEEN '1000-01-01' AND '9999-12-28'),
  CONSTRAINT tc_reminder_minute CHECK (minute BETWEEN 0 AND 1439)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='itech.tasks-calendar.v2';

CREATE TABLE tc_hold (
  workspace VARBINARY(128) NOT NULL,
  member_ref VARBINARY(128) NOT NULL,
  id VARCHAR(80) NOT NULL,
  title VARCHAR(160) NOT NULL,
  calendar_date DATE NOT NULL,
  start_minute SMALLINT UNSIGNED NOT NULL,
  duration_minute SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (workspace,member_ref,id),
  INDEX tc_hold_date (workspace,member_ref,calendar_date,start_minute),
  CONSTRAINT tc_hold_owner FOREIGN KEY (workspace,member_ref)
    REFERENCES tc_revisions (workspace,member_ref),
  CONSTRAINT tc_hold_title CHECK (CHAR_LENGTH(TRIM(title)) > 0),
  CONSTRAINT tc_hold_day CHECK (calendar_date BETWEEN '1000-01-01' AND '9999-12-28'),
  CONSTRAINT tc_hold_start CHECK (start_minute BETWEEN 0 AND 1439),
  CONSTRAINT tc_hold_duration CHECK (duration_minute BETWEEN 1 AND 1440)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='itech.tasks-calendar.v2';
