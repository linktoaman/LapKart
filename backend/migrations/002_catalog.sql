CREATE TABLE catalog_product (
    id VARCHAR(64) NOT NULL CONSTRAINT pk_catalog_product PRIMARY KEY,
    type VARCHAR(16) NOT NULL,
    brand VARCHAR(128),
    model VARCHAR(128),
    name VARCHAR(256) NOT NULL,
    category VARCHAR(128),
    description TEXT,
    price_minor BIGINT NOT NULL,
    currency VARCHAR(3) NOT NULL,
    stock INTEGER DEFAULT '0' NOT NULL,
    processor VARCHAR(128),
    ram_gb INTEGER,
    storage_gb INTEGER,
    screen_inches FLOAT,
    width_mm FLOAT,
    depth_mm FLOAT,
    thickness_mm FLOAT,
    capabilities JSON,
    max_screen_inches FLOAT,
    max_width_mm FLOAT,
    max_depth_mm FLOAT,
    max_thickness_mm FLOAT,
    required_capabilities JSON,
    version INTEGER DEFAULT '1' NOT NULL,
    published BOOLEAN DEFAULT FALSE NOT NULL,
    featured_position INTEGER,
    brand_search TEXT NOT NULL,
    model_search TEXT NOT NULL,
    name_search TEXT NOT NULL,
    category_search TEXT NOT NULL,
    processor_search TEXT NOT NULL,
    CONSTRAINT ck_catalog_product_type CHECK (type IN ('laptop', 'accessory')),
    CONSTRAINT ck_catalog_product_nonnegative_price CHECK (price_minor >= 0),
    CONSTRAINT ck_catalog_product_nonnegative_stock CHECK (stock >= 0),
    CONSTRAINT ck_catalog_product_positive_version CHECK (version >= 1),
    CONSTRAINT ck_catalog_product_positive_capacity CHECK (
        ram_gb > 0 AND storage_gb > 0
    ),
    CONSTRAINT ck_catalog_product_positive_measurement CHECK (
        screen_inches > 0 AND width_mm > 0 AND depth_mm > 0
        AND thickness_mm > 0 AND max_screen_inches > 0 AND max_width_mm > 0
        AND max_depth_mm > 0 AND max_thickness_mm > 0
    )
);
CREATE INDEX ix_catalog_product_published_id ON catalog_product (published, id);

CREATE TABLE catalog_image (
    product_id VARCHAR(64) NOT NULL,
    id VARCHAR(64) NOT NULL,
    alt VARCHAR(256) NOT NULL,
    storage_key VARCHAR(1024) NOT NULL,
    content_type VARCHAR(64) NOT NULL,
    position INTEGER DEFAULT '0' NOT NULL,
    CONSTRAINT pk_catalog_image PRIMARY KEY (product_id, id),
    CONSTRAINT fk_catalog_image_product_id_catalog_product
        FOREIGN KEY (product_id) REFERENCES catalog_product(id) ON DELETE CASCADE
);

CREATE TABLE catalog_popular_brand (
    name VARCHAR(128) NOT NULL CONSTRAINT pk_catalog_popular_brand PRIMARY KEY,
    position INTEGER NOT NULL
);

CREATE TABLE catalog_offer (
    id VARCHAR(64) NOT NULL CONSTRAINT pk_catalog_offer PRIMARY KEY,
    title VARCHAR(256) NOT NULL,
    details TEXT,
    position INTEGER NOT NULL,
    published BOOLEAN DEFAULT FALSE NOT NULL
);

CREATE TABLE catalog_offer_product (
    offer_id VARCHAR(64) NOT NULL,
    product_id VARCHAR(64) NOT NULL,
    position INTEGER DEFAULT '0' NOT NULL,
    CONSTRAINT pk_catalog_offer_product PRIMARY KEY (offer_id, product_id),
    CONSTRAINT fk_catalog_offer_product_offer_id_catalog_offer
        FOREIGN KEY (offer_id) REFERENCES catalog_offer(id) ON DELETE CASCADE,
    CONSTRAINT fk_catalog_offer_product_product_id_catalog_product
        FOREIGN KEY (product_id) REFERENCES catalog_product(id)
);
