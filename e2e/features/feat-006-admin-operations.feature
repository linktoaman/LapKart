Feature: FEAT-006 Public Retailer Tools and Selective Recovery

  @FEAT-006 @FAC-001
  Scenario: A visitor publishes and edits listings without signing in
    Given the Cedar Studio Laptop is published with 16 GB of memory
    And a fresh visitor opens the retailer tools without signing in
    When the visitor changes the laptop memory to 32 GB
    And the visitor publishes a Cedar Travel Sleeve at $40.00 for screens up to 14 inches with 4 in stock
    And the visitor uploads a synthetic blue product image
    Then shoppers see 32 GB of memory on the laptop listing
    And shoppers see the sleeve at $40.00 with a 14-inch maximum screen size, the blue image, and 4 available
    When the visitor changes the sleeve price to $45.00, the maximum screen size to 15 inches, and the stock to 2
    And the visitor replaces the sleeve image with a synthetic plum image
    Then shoppers see $45.00, the 15-inch maximum screen size, the plum image instead of the blue image, and 2 available
    And a shopper can add the sleeve to their cart
    When the visitor sets the sleeve stock to zero
    Then the sleeve is still listed but marked out of stock
    And the shopper cannot add another sleeve or buy the one already in the cart

  @FEAT-006 @FAC-001
  Scenario: Invalid catalog edits and unpublication do not alter a saved receipt
    Given a shopper's saved receipt lists two Cedar Travel Hubs at $25.00 each and one Cedar Sleeve at $35.00 for a total of $85.00
    And the Cedar Travel Hub appears in accessory browsing, search, and compatible recommendations for the Cedar Studio Laptop
    When a visitor tries to save a negative price and negative stock for the hub without signing in
    Then both fields explain that negative values are not allowed
    And the existing price and stock remain unchanged
    When the visitor saves the hub at $28.00 with 3 in stock
    Then shoppers see the new price and stock
    When the visitor confirms unpublishing the hub
    Then the hub no longer appears in accessory browsing, search, or compatible recommendations for the Cedar Studio Laptop
    And the saved receipt still shows the original items, quantities, prices, and $85.00 total

  @FEAT-006 @FAC-002
  Scenario: A visitor advances and corrects a simulated order without seeing private tracking details
    Given a shopper completes a simulated purchase of two Cedar Travel Hubs and one Cedar Sleeve
    And the shopper saves the private tracking link from checkout separately
    When a fresh visitor opens the simulated order in the retailer tools without signing in
    Then the summary shows the order ID, both items and their quantities, the $85.00 total, and the Placed status
    And the summary does not show the shopper's delivery details or private tracking link
    When the visitor attempts to move directly to Shipped as a standard update
    Then the attempt is rejected and the order remains Placed with Packed as the only standard next stage
    When the visitor advances the order to Packed
    Then the order shows Packed and the shopper sees Packed through the saved link
    When the visitor tries to correct the order back to Placed without giving a reason
    Then the visitor is asked to choose a reason and the order remains Packed
    When the visitor saves the correction with the reason “Reversed a premature update”
    Then the retailer view confirms the correction and shows Placed without exposing correction history
    And the shopper sees Placed through the saved link without seeing the correction reason

  @FEAT-006 @FAC-003
  Scenario: Unapproved sales analytics are not offered
    Given simulated sales analytics are not enabled for the pilot
    When a fresh visitor opens the retailer dashboard without signing in
    Then the dashboard shows the retailer tools but does not offer a sales analytics view
