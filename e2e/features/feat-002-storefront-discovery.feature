Feature: FEAT-002 Public Storefront and Discovery

  @FEAT-002 @FAC-001
  Scenario: A fresh visitor follows curated Home links and finds published listings through search
    Given a first-time visitor has not signed in
    When the visitor opens Home
    Then Featured products, Popular brands, Shop by category, and Promotional offers each show content
    When the visitor opens the featured Dell Meadow 14
    Then the Dell Meadow 14 product details and image are visible
    When the visitor returns to Home and selects HP from Popular brands
    Then the laptop catalog opens with HP selected and shows HP Harbor 14
    When the visitor returns to Home and selects USB Hubs from Shop by category
    Then the accessories catalog opens with USB Hubs selected and shows the Northstar Docklet USB Hub
    When the visitor opens the Northstar Docklet USB Hub from those results
    Then the hub's product details and image are visible
    When the visitor returns to Home and follows the Apple laptops for everyday work offer to Apple Drift 13
    Then the Apple Drift 13 product details open
    When the visitor searches the laptop catalog for Dell
    Then the results show Dell Meadow 14, Dell Meadow Studio 16, and Dell Meadow Go 13
    When the visitor opens Dell Meadow 14 from the search results
    Then the laptop's price of $849.00, 16 GB of RAM, and product image are visible without signing in

  @FEAT-002 @FAC-002
  Scenario: A shopper inspects a laptop and a sold-out accessory
    Given the public storefront lists Dell laptops and USB Hubs
    When the shopper selects Dell in the laptop catalog
    Then the results show Dell laptops including Dell Meadow 14
    When the shopper opens Dell Meadow 14
    Then the shopper sees its product image, a price of $849.00, and 16 GB of RAM
    And the laptop is marked in stock
    When the shopper browses accessories and selects USB Hubs
    Then the results show the Northstar Docklet USB Hub
    When the shopper opens the Northstar Docklet USB Hub
    Then the shopper sees its product image, a price of $39.00, and USB-C listed as a required capability
    And the hub is marked out of stock and cannot be added to the cart

  @FEAT-002 @FAC-003
  Scenario: Price and memory filters narrow a laptop brand search together
    Given the shopper is browsing a public laptop catalog with listings that vary by brand, price, and memory
    When the shopper searches for Dell
    Then the results show Dell Meadow 14, Dell Meadow Studio 16, and Dell Meadow Go 13
    When the shopper applies a maximum price of $1,000.00
    Then only Dell Meadow 14 and Dell Meadow Go 13 remain
    When the shopper also selects 16 GB of RAM
    Then only Dell Meadow 14 remains, matching the Dell search, the maximum price, and the selected memory

  @FEAT-002 @FAC-004
  Scenario: Clearing either conflicting criterion restores results in the laptop catalog
    Given the shopper is browsing a public laptop catalog that contains Dell and ASUS laptops
    When the shopper searches for Dell and selects ASUS as the brand
    Then the catalog shows no matching products and offers a way to change or clear the criteria
    When the shopper removes the ASUS filter
    Then Dell laptops return in the same catalog with the Dell search still applied
    When the shopper selects ASUS again
    Then the catalog shows no matching products again
    When the shopper clears only the Dell search
    Then ASUS Field 15 appears in the same catalog with the ASUS filter still applied
