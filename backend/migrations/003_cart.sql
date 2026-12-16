CREATE TABLE cart (
    shopper_id VARCHAR(43) NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,
    currency VARCHAR(3),
    CONSTRAINT pk_cart PRIMARY KEY (shopper_id),
    CONSTRAINT fk_cart_shopper_id_access_invite FOREIGN KEY (shopper_id)
        REFERENCES access_invite (shopper_id) ON DELETE CASCADE,
    CONSTRAINT ck_cart_nonnegative_revision CHECK (revision >= 0)
);

CREATE TABLE cart_item (
    shopper_id VARCHAR(43) NOT NULL,
    product_id VARCHAR(64) NOT NULL,
    quantity INTEGER NOT NULL,
    CONSTRAINT pk_cart_item PRIMARY KEY (shopper_id, product_id),
    CONSTRAINT fk_cart_item_shopper_id_cart FOREIGN KEY (shopper_id)
        REFERENCES cart (shopper_id) ON DELETE CASCADE,
    CONSTRAINT ck_cart_item_positive_quantity CHECK (quantity > 0)
);

CREATE TABLE checkout_quote (
    shopper_id VARCHAR(43) NOT NULL,
    reference_hash VARCHAR(64) NOT NULL,
    review_hash VARCHAR(64) NOT NULL,
    CONSTRAINT pk_checkout_quote PRIMARY KEY (shopper_id),
    CONSTRAINT fk_checkout_quote_shopper_id_cart FOREIGN KEY (shopper_id)
        REFERENCES cart (shopper_id) ON DELETE CASCADE
);
