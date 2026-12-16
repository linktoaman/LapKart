Feature: FEAT-004 Cart and Checkout

  @FEAT-004 @FAC-001
  Scenario: The cart recalculates quantities and blocks checkout with unresolved stock or no items
    Given a signed-in shopper has an empty cart
    And the catalog has a Juniper Notebook for $800.00 and three Juniper Sleeves for $40.00 each
    When the shopper adds one notebook and one sleeve
    Then the line totals are $800.00 and $40.00 and the cart total is $840.00
    When the shopper saves a quantity of two sleeves
    Then the sleeve line total is $80.00 and the cart total is $880.00
    When the shopper tries to increase the quantity to four sleeves
    Then the shopper is told that only three sleeves are available
    And the saved sleeve quantity remains two and checkout is blocked until the quantity is corrected
    When the shopper corrects the sleeve quantity to three
    Then the sleeve line total is $120.00 and the cart total is $920.00
    And the shopper can continue to checkout
    When the shopper removes the sleeve line
    Then only the notebook remains and the cart total is $800.00
    When the shopper removes the notebook
    Then the cart is empty and the shopper cannot continue to checkout

  @FEAT-004 @FAC-002
  Scenario: Required fictional details lead to a complete review without payment credentials
    Given a signed-in shopper has one Juniper Notebook and two Juniper Sleeves in the cart
    When the shopper submits the delivery form without a name, street, city, or postal code
    Then each missing detail is flagged and the shopper stays on the delivery form
    When the shopper supplies a fictional name, street, city, and postal code and continues
    Then the review shows the fictional delivery details
    And it shows one notebook at $800.00 and two sleeves at $40.00 each, with line totals of $800.00 and $80.00 and an order total of $880.00
    And it explains that no tax or delivery fees are calculated
    And neither the delivery form nor the simulated payment review asks for payment credentials

  @FEAT-004 @FAC-003
  Scenario: A simulated decline is retryable and a repeated success does not place a second order
    Given a signed-in shopper has reviewed one Juniper Notebook and two Juniper Sleeves with fictional delivery details
    When the shopper submits the order with a simulated decline
    Then the shopper sees the decline and retains the reviewed items and fictional details
    And no order is created and neither product's stock changes
    When the shopper retries with a simulated success without rebuilding the cart
    Then the shopper receives a confirmation with status Placed
    And stock decreases by one notebook and two sleeves
    When the same successful submission is repeated
    Then the original Placed order is returned and stock does not decrease again

  @FEAT-004 @FAC-004
  Scenario: A stock change after review rejects the whole mixed order
    Given a signed-in shopper has reviewed one Juniper Notebook and two Juniper Sleeves with fictional delivery details
    And the available sleeve stock drops to one after the review
    When the shopper tries to place the reviewed order with a simulated success
    Then the shopper is directed to correct the sleeve quantity before reviewing again
    And no order is placed and neither product's stock changes as a result of the attempt
    When the shopper reduces the sleeve quantity to one and reviews the cart again
    Then the review shows one notebook and one sleeve for $840.00

  @FEAT-004 @FAC-004
  Scenario: A price change requires a fresh review before placement
    Given a signed-in shopper has reviewed one Juniper Notebook and two Juniper Sleeves for $880.00 with fictional delivery details
    And the sleeve price changes to $50.00 after the review
    When the shopper tries to place the reviewed order with a simulated success
    Then no order is placed at the old price and the shopper is prompted to review again
    When the shopper reviews the updated cart
    Then the review shows two sleeves at $50.00 each and a new total of $900.00

  @FEAT-004 @FAC-004
  Scenario: Two shoppers cannot both buy the last unit
    Given only one Juniper Travel Hub is in stock
    And two signed-in shoppers have each reviewed a separate cart containing one hub with fictional delivery details
    When both shoppers attempt to place their orders with simulated success at the same time
    Then one shopper receives a Placed confirmation and the other is told the hub is no longer available
    And there is only one order for the hub and its stock is zero

  @FEAT-004 @FAC-005
  Scenario: An enabled bundle discount follows eligibility through confirmation
    Given an approved bundle offer is enabled for a $30.00 discount on a Juniper Notebook with at least two Juniper Sleeves
    And a signed-in shopper has one notebook and two sleeves in the cart at regular prices of $800.00 and $40.00 respectively
    When the shopper opens the cart
    Then the cart shows a $30.00 discount and a total of $850.00
    When the shopper reduces the sleeve quantity to one
    Then the discount is removed and the total is $840.00 before the order is submitted
    When the shopper restores the second sleeve and reviews the order with fictional delivery details
    Then the review shows a $30.00 discount and a total of $850.00
    When the shopper places the order with a simulated success
    Then the confirmation shows the same $30.00 discount and $850.00 total
