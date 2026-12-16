CREATE TABLE admin_audit (
    id VARCHAR(32) NOT NULL,
    actor VARCHAR(512) NOT NULL,
    occurred_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resource_type VARCHAR(16) NOT NULL,
    resource_id VARCHAR(64) NOT NULL,
    action VARCHAR(24) NOT NULL,
    before_data JSON,
    after_data JSON NOT NULL,
    reason VARCHAR(240),
    CONSTRAINT pk_admin_audit PRIMARY KEY (id),
    CONSTRAINT ck_admin_audit_resource CHECK (resource_type IN ('product', 'order'))
);

CREATE INDEX ix_admin_audit_resource
    ON admin_audit (resource_type, resource_id, occurred_at);
