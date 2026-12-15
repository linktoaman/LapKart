Feature: FEAT-001 Pilot Access

  @FEAT-001 @FAC-001
  Scenario: An invited shopper returns to the same account with a new link
    Given an invited shopper is signed out
    When the shopper requests a personal sign-in link for their invited email address
    And opens the link from the email
    Then the shopper sees a confirmation page and remains signed out
    When the shopper chooses to continue
    Then the shopper reaches Home signed in to their shopper account
    When the shopper signs out
    Then the shopper returns to shopper sign-in
    When the shopper requests a new link for the same email address
    And opens the new email link and chooses to continue
    Then the shopper reaches Home signed in to the same shopper account

  @FEAT-001 @FAC-002
  Scenario: An already used link offers a fresh link instead of signing in
    Given a signed-out invited shopper has a personal link that has already been used
    When the shopper opens the link and chooses to continue
    Then the shopper is told the link cannot be used and remains signed out
    When the shopper chooses to request a fresh link
    Then the shopper returns to shopper sign-in and can request a new link

  @FEAT-001 @FAC-002
  Scenario: An expired link offers a fresh link instead of signing in
    Given a signed-out invited shopper has a personal link that expired before it was used
    When the shopper opens the link and chooses to continue
    Then the shopper is told the link cannot be used and remains signed out
    When the shopper chooses to request a fresh link
    Then the shopper returns to shopper sign-in and can request a new link

  @FEAT-001 @FAC-003
  Scenario: An authorized administrator signs in through the retailer and signs out
    Given a signed-out staff member is authorized to access the Admin Dashboard
    When the staff member starts staff sign-in and completes the retailer's identity verification
    Then the staff member reaches the Admin Dashboard
    When the staff member signs out
    Then the staff member returns to staff sign-in and no longer has access to the Admin Dashboard
