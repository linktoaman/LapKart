CREATE TABLE access_invite (
    shopper_id VARCHAR(43) CONSTRAINT pk_access_invite PRIMARY KEY NOT NULL,
    email VARCHAR(254) NOT NULL,
    email_key VARCHAR(254) NOT NULL CONSTRAINT uq_access_invite_email_key UNIQUE,
    revoked_at BIGINT
);

CREATE TABLE access_shopper_link (
    verifier_hash VARCHAR(64) CONSTRAINT pk_access_shopper_link PRIMARY KEY NOT NULL,
    shopper_id VARCHAR(43) NOT NULL,
    expires_at BIGINT NOT NULL,
    consumed_at BIGINT,
    revoked_at BIGINT,
    CONSTRAINT fk_access_shopper_link_shopper_id_access_invite
        FOREIGN KEY (shopper_id) REFERENCES access_invite(shopper_id) ON DELETE CASCADE
);
CREATE INDEX ix_access_shopper_link_shopper_id ON access_shopper_link (shopper_id);

CREATE TABLE access_federation_flow (
    state_hash VARCHAR(64) CONSTRAINT pk_access_federation_flow PRIMARY KEY NOT NULL,
    browser_hash VARCHAR(64) NOT NULL,
    expires_at BIGINT NOT NULL,
    consumed_at BIGINT
);

CREATE TABLE access_session (
    verifier_hash VARCHAR(64) CONSTRAINT pk_access_session PRIMARY KEY NOT NULL,
    shopper_id VARCHAR(43),
    staff_subject VARCHAR(512),
    expires_at BIGINT NOT NULL,
    revoked_at BIGINT,
    CONSTRAINT fk_access_session_shopper_id_access_invite
        FOREIGN KEY (shopper_id) REFERENCES access_invite(shopper_id) ON DELETE CASCADE,
    CONSTRAINT ck_access_session_one_identity CHECK (
        (shopper_id IS NOT NULL AND staff_subject IS NULL) OR
        (shopper_id IS NULL AND staff_subject IS NOT NULL)
    )
);
CREATE INDEX ix_access_session_shopper_id ON access_session (shopper_id);
CREATE INDEX ix_access_session_staff_subject ON access_session (staff_subject);
