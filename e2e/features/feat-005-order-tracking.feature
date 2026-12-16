Feature: FEAT-005 Order Confirmation and Tracking

  @FEAT-005 @FAC-001
  Scenario: A successful simulated purchase shows a complete confirmation
    Given a signed-in shopper has a previous order and has reviewed a new purchase of two Alder Sleeves at $35.00 each
    And the shopper entered the fictional delivery details Avery Example, 30 Fictional Way, Exampleville, 00003
    When the shopper places the new order using a successful simulated payment
    Then the confirmation shows an order number different from the previous order's number
    And the new order's status is Placed
    And the confirmation lists two Alder Sleeves at $35.00 each and a final total of $70.00
    And the confirmation shows Avery Example, 30 Fictional Way, Exampleville, 00003 as the fictional delivery details

  @FEAT-005 @FAC-002
  Scenario: A returning shopper sees saved progress and a later correction
    Given a shopper previously placed an order for one Alder Travel Hub and signed out
    And another shopper has also placed an order
    And an authorized staff member has advanced the hub order from Placed to Packed
    When the first shopper signs back in and opens their order history
    Then they see their previous hub order but not the other shopper's order
    When they open their hub order
    Then the tracking view shows Packed
    When an authorized staff member saves a correction because the order was marked Packed prematurely
    And the shopper returns to their order history and reopens the hub order
    Then the tracking view shows Placed instead of Packed

  @FEAT-005 @FAC-003
  Scenario: A receipt preserves purchase details after a price change and removal
    Given a signed-in shopper bought one Alder Travel Hub at $25.00 for an order total of $25.00
    When an authorized staff member raises the hub's catalog price to $32.00
    And the shopper opens the receipt from their order history
    Then the receipt still lists one Alder Travel Hub at $25.00 and an order total of $25.00
    When the staff member removes the hub from the storefront
    And the shopper reopens the receipt
    Then the receipt still lists one Alder Travel Hub at $25.00 and an order total of $25.00
