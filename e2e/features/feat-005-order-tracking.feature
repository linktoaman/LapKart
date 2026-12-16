Feature: FEAT-005 Private-Link Confirmation and Tracking

  @FEAT-005 @FAC-001
  Scenario: A successful simulated purchase offers a private tracking link
    Given a shopper has reviewed a simulated purchase of two Alder Sleeves at $35.00 each
    And the shopper entered the fictional delivery details Avery Example, 30 Fictional Way, Exampleville, 00003
    When the shopper places the order using a successful simulated payment
    Then the confirmation shows a public order ID and a status of Placed
    And the confirmation lists two Alder Sleeves at $35.00 each and a final total of $70.00
    And the confirmation shows Avery Example, 30 Fictional Way, Exampleville, 00003 as the fictional delivery details
    And the shopper can save the private tracking link shown on the confirmation
    And the confirmation advises the shopper to save or bookmark the link and keep it private

  @FEAT-005 @FAC-002
  Scenario: A saved private link shows current progress and preserves the original receipt
    Given a shopper has saved the private tracking link from confirmation after a successful simulated purchase of one Alder Travel Hub at $25.00
    When an authorized staff member advances the order from Placed to Packed
    And the shopper opens the saved link in a fresh browser without signing in
    Then tracking shows Packed
    And the receipt lists one Alder Travel Hub at $25.00 and a final total of $25.00
    When the staff member corrects the status because the order was marked Packed prematurely
    And the shopper reopens the saved link
    Then tracking shows Placed instead of Packed
    When the staff member raises the hub's catalog price to $32.00
    And the shopper reopens the saved link
    Then the receipt still lists one Alder Travel Hub at $25.00 and a final total of $25.00
    When the staff member removes the hub from the storefront
    And the shopper reopens the saved link
    Then the receipt still lists one Alder Travel Hub at $25.00 and a final total of $25.00

  @FEAT-005 @FAC-003
  Scenario: An incomplete tracking link shows a friendly message
    Given a shopper has completed a successful simulated purchase of two Alder Sleeves and saved the private tracking link from confirmation
    When the shopper opens an incomplete copy of that link in a fresh browser
    Then the tracking page explains that a valid tracking link is required
    And no receipt or order progress is shown
