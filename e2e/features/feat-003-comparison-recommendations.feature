Feature: FEAT-003 Comparison and Recommendations

  @FEAT-003 @FAC-001
  Scenario: Two and then three laptops show specifications side by side
    Given a signed-in shopper has an empty comparison shortlist
    And the laptop catalog includes Dell Alder 14, HP Cove 15, and Lenovo Vale 13 with no published storage capacity for Lenovo Vale 13
    When the shopper selects Dell Alder 14 and HP Cove 15 for comparison and opens the comparison
    Then the comparison shows those two laptops side by side
    And the price, processor, RAM, storage, screen size, dimensions, and ports and capabilities rows align under the corresponding laptops
    And Dell Alder 14 shows a price of $849.00 and 16 GB of RAM while HP Cove 15 shows a price of $1,099.00 and 32 GB of RAM
    When the shopper returns to the laptop catalog, adds Lenovo Vale 13, and reopens the comparison
    Then all three laptops appear in the same aligned rows
    And the storage row shows 512 GB for Dell Alder 14, 1024 GB for HP Cove 15, and Unavailable for Lenovo Vale 13

  @FEAT-003 @FAC-002
  Scenario: The shopper replaces a laptop after reaching the three-model limit
    Given a signed-in shopper has selected Dell Alder 14, HP Cove 15, and Lenovo Vale 13 for comparison
    When the shopper tries to add ASUS Summit 17 from the laptop catalog
    Then the shopper is told that up to three laptops can be compared and one must be removed first
    When the shopper opens the comparison
    Then it still shows Dell Alder 14, HP Cove 15, and Lenovo Vale 13 without ASUS Summit 17
    When the shopper removes HP Cove 15, returns to the catalog to add ASUS Summit 17, and reopens the comparison
    Then the comparison shows Dell Alder 14, Lenovo Vale 13, and ASUS Summit 17 without HP Cove 15

  @FEAT-003 @FAC-003
  Scenario: Only verified fit and connection matches are recommended
    Given a signed-in shopper can browse Dell Alder 14 and laptop bags and hubs with published compatibility rules
    And Northstar Fitted Laptop Bag fits the laptop and Northstar Relay USB-C Hub uses a port the laptop supports
    And Northstar Relay USB-A Hub needs a port the laptop does not support and Northstar Unmeasured Laptop Bag has no published maximum laptop width
    When the shopper opens Dell Alder 14
    Then Compatible accessories shows only Northstar Fitted Laptop Bag and Northstar Relay USB-C Hub
    And the bag explanation says the laptop fits within the bag's dimensions and the hub explanation says the laptop supports the hub's required connection
    When the laptop's width is removed from its published specifications and the shopper reloads the product page
    Then Northstar Fitted Laptop Bag is no longer recommended
    And Northstar Relay USB-C Hub remains recommended with its connection explanation

  @FEAT-003 @FAC-003
  Scenario: The shopper is told when no accessory can be verified
    Given a signed-in shopper can browse ASUS Summit 17 and the catalog's bags and hubs
    And the laptop is too wide for the fitted bag, the other bag has no published maximum laptop width, and neither hub can connect to the laptop's HDMI port
    When the shopper opens ASUS Summit 17
    Then the product page explains that there are no verified recommendations for this laptop
    And no accessory is shown as compatible

  @FEAT-003 @FAC-004
  Scenario: When enabled, purchase suggestions do not claim compatibility
    Given frequently bought together suggestions have been approved for the pilot and are enabled
    And a signed-in shopper can browse Dell Alder 14 with approved purchase evidence for Northstar Relay USB-A Hub
    And Dell Alder 14 does not support the connection required by that hub
    And HP Cove 15 has no approved purchase evidence
    When the shopper opens Dell Alder 14
    Then Northstar Relay USB-A Hub appears as a frequently bought together suggestion
    And the hub has no compatible claim and is absent from Compatible accessories
    When the shopper opens HP Cove 15
    Then no frequently bought together label appears
