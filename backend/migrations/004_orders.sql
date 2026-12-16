ALTER TABLE checkout_quote ADD COLUMN line_hashes JSON;

CREATE TABLE shopper_order (
    id VARCHAR(32) NOT NULL,
    shopper_id VARCHAR(43) NOT NULL,
    status VARCHAR(32) NOT NULL,
    fictional_details JSON NOT NULL,
    currency VARCHAR(3) NOT NULL,
    subtotal_minor BIGINT NOT NULL,
    discount_minor BIGINT NOT NULL,
    total_minor BIGINT NOT NULL,
    placed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_shopper_order PRIMARY KEY (id),
    CONSTRAINT uq_shopper_order_shopper_id_id UNIQUE (shopper_id, id),
    CONSTRAINT fk_shopper_order_shopper_id_access_invite FOREIGN KEY (shopper_id)
        REFERENCES access_invite (shopper_id) ON DELETE CASCADE,
    CONSTRAINT ck_shopper_order_consistent_totals CHECK (
        discount_minor >= 0 AND total_minor >= 0
        AND total_minor = subtotal_minor - discount_minor
    )
);

CREATE TABLE order_line (
    order_id VARCHAR(32) NOT NULL,
    product_id VARCHAR(64) NOT NULL,
    name VARCHAR(256) NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price_minor BIGINT NOT NULL,
    CONSTRAINT pk_order_line PRIMARY KEY (order_id, product_id),
    CONSTRAINT fk_order_line_order_id_shopper_order FOREIGN KEY (order_id)
        REFERENCES shopper_order (id) ON DELETE CASCADE,
    CONSTRAINT ck_order_line_positive_quantity CHECK (quantity > 0),
    CONSTRAINT ck_order_line_nonnegative_price CHECK (unit_price_minor >= 0)
);

CREATE TABLE order_submission (
    shopper_id VARCHAR(43) NOT NULL,
    key_hash VARCHAR(64) NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    order_id VARCHAR(32) NOT NULL,
    CONSTRAINT pk_order_submission PRIMARY KEY (shopper_id, key_hash),
    CONSTRAINT uq_order_submission_order_id UNIQUE (order_id),
    CONSTRAINT fk_order_submission_owned_order FOREIGN KEY (shopper_id, order_id)
        REFERENCES shopper_order (shopper_id, id) ON DELETE CASCADE
);
