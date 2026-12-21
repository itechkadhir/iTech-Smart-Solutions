CREATE TABLE tc_schema (
  version INT PRIMARY KEY,
  signature CHAR(64) NOT NULL
) ENGINE=InnoDB COMMENT='itech.tasks-calendar.v1';

CREATE TABLE tc_revisions (
  workspace VARBINARY(128) NOT NULL,
  member_ref VARBINARY(128) NOT NULL,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace,member_ref)
) ENGINE=InnoDB COMMENT='itech.tasks-calendar.v1';

CREATE TABLE tc_lists (
  workspace VARBINARY(128) NOT NULL,
  member_ref VARBINARY(128) NOT NULL,
  id VARCHAR(80) NOT NULL,
  position INT UNSIGNED NOT NULL,
  name VARCHAR(70) NOT NULL,
  PRIMARY KEY (workspace,member_ref,id),
  CONSTRAINT tc_list_owner FOREIGN KEY (workspace,member_ref)
    REFERENCES tc_revisions (workspace,member_ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='itech.tasks-calendar.v1';

CREATE TABLE tc_tasks (
  workspace VARBINARY(128) NOT NULL,
  member_ref VARBINARY(128) NOT NULL,
  id VARCHAR(80) NOT NULL,
  list_id VARCHAR(80) NOT NULL,
  position INT UNSIGNED NOT NULL,
  details JSON NOT NULL,
  PRIMARY KEY (workspace,member_ref,id),
  CONSTRAINT tc_task_list FOREIGN KEY (workspace,member_ref,list_id)
    REFERENCES tc_lists (workspace,member_ref,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='itech.tasks-calendar.v1';

CREATE TABLE tc_stars (
  workspace VARBINARY(128) NOT NULL,
  member_ref VARBINARY(128) NOT NULL,
  actor_ref VARBINARY(128) NOT NULL,
  task_id VARCHAR(80) NOT NULL,
  PRIMARY KEY (workspace,member_ref,task_id,actor_ref),
  CONSTRAINT tc_star_task FOREIGN KEY (workspace,member_ref,task_id)
    REFERENCES tc_tasks (workspace,member_ref,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='itech.tasks-calendar.v1';
