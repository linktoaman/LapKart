Feature: FEAT-004 Anonymous Cart and Simulated Checkout

  @FEAT-004 @FAC-001
  Scenario: An anonymous cart reopens only in the browser that saved it
    Given the published Juniper Notebook is available for $800.00 with five in stock
    And both of the visitor's separate browser sessions start with an empty cart and no sign-in
    When the visitor saves two notebooks in the first browser and leaves the cart
    And the visitor reopens the cart in that same browser
    Then the cart still shows two notebooks for $1,600.00 and can continue to checkout
    When the visitor opens the cart in the separate browser session
    Then that cart is still empty
    When the visitor saves one notebook in the separate browser session
    Then that cart shows one notebook and the first browser's cart still shows two

  @FEAT-004 @FAC-002
  Scenario: An anonymous visitor retries a simulated decline and receives a private tracking link
    Given a visitor has not signed in and five Juniper Notebooks and three Juniper Sleeves are in stock
    And the visitor has reviewed one notebook and two sleeves for $880.00 using fictional delivery details
    When the visitor submits the order with a simulated decline
    Then the visitor sees the decline and the same reviewed items, total, and fictional details
    And no order is placed and stock remains at five notebooks and three sleeves
    When the visitor retries with a simulated success without signing in or rebuilding the cart
    Then the visitor receives a Placed confirmation for $880.00 with a private tracking link for that order
    And exactly one order is placed and stock is four notebooks and one sleeve

  @FEAT-004 @FAC-003
  Scenario: Retrying an interrupted confirmation returns the original order and link
    Given a visitor has reviewed one Juniper Notebook and two Juniper Sleeves for $880.00 with fictional delivery details and no sign-in
    And five notebooks and three sleeves are in stock
    When the visitor submits a simulated success and the confirmation is interrupted after the order is placed but before the browser receives it
    Then the visitor is told that placement could not be confirmed
    And the placed order and its private tracking link are captured before retrying
    And stock is four notebooks and one sleeve
    When the visitor repeats the identical submission from the original browser cart without editing or reviewing it again
    Then the visitor receives the same Placed order and the exact same private tracking link
    And there is still only one order and stock is still four notebooks and one sleeve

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

  @FEAT-004 @FAC-006
  Scenario: Required fictional details lead to a complete review without payment credentials
    Given a signed-in shopper has one Juniper Notebook and two Juniper Sleeves in the cart
    When the shopper submits the delivery form without a name, street, city, or postal code
    Then each missing detail is flagged and the shopper stays on the delivery form
    When the shopper supplies a fictional name, street, city, and postal code and continues
    Then the review shows the fictional delivery details
    And it shows one notebook at $800.00 and two sleeves at $40.00 each, with line totals of $800.00 and $80.00 and an order total of $880.00
    And it explains that no tax or delivery fees are calculated
    And neither the delivery form nor the simulated payment review asks for payment credentials
