Feature: FEAT-001 Pilot Access Without Sign-In

  @FEAT-001 @FAC-001
  Scenario: A fresh visitor places a simulated order from the storefront
    Given the Linden Travel Hub is published and in stock
    And the visitor has no existing session
    When the visitor opens the storefront and adds the hub to their cart
    And completes checkout using the pilot's fictional sample delivery details and a successful simulated payment
    Then the visitor sees confirmation that the simulated order was placed
    And the visitor was not asked to sign in or provide an access email at any point

  @FEAT-001 @FAC-002
  Scenario: A fresh visitor updates a listing and advances a simulated order
    Given the Linden Laptop Sleeve is available to edit in the retailer catalog
    And a simulated order for the sleeve is Placed
    And the visitor has no existing session or assigned role
    When the visitor opens the retailer tools and saves a 15-inch fit, a price of $32.00, and 6 units in stock for the sleeve
    Then reopening the listing shows the saved fit, price, and stock
    When the visitor opens the order and advances it once from Placed to Packed
    Then reopening the order shows Packed
    And the visitor was not asked to sign in or obtain a role at any point

  @FEAT-001 @FAC-003
  Scenario: Public navigation omits access controls and former access destinations do not sign anyone in
    Given the visitor has no existing session
    When the visitor opens the storefront and the retailer tools
    Then neither navigation offers sign-in, registration, or sign-out
    When the visitor opens the former shopper sign-in page, shopper email-link destination, and staff sign-in page directly
    Then each destination reports that the page is unavailable without offering a sign-in flow
    And none of the former destinations signs the visitor in
