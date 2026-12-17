Feature: FEAT-007 Browser-Local Wishlist (Deferrable)

  @FEAT-007 @FAC-001
  Scenario: Saved items survive reopening the same browser but do not follow the shopper to a fresh browser
    Given Wishlist has been approved for the pilot and is enabled
    And a shopper has no saved items in their browser
    And the catalog offers an Alderfield Notebook and an Alderfield Sleeve
    When the shopper saves the notebook and the sleeve, then closes and reopens the same browser
    Then both the notebook and the sleeve are still saved
    When the shopper removes the sleeve from the wishlist
    Then only the notebook remains saved, even after refreshing the wishlist
    When the shopper opens the wishlist in a fresh browser
    Then neither the notebook nor the sleeve is saved there

  @FEAT-007 @FAC-002
  Scenario: Retrying an unconfirmed move adds only one unit and blocked items stay saved
    Given Wishlist has been approved for the pilot and is enabled
    And a shopper saved an Alderfield Notebook, an Alderfield Sleeve, an Alderfield Hub, and an Alderfield Stand in the current browser while they were available
    And the cart contains one notebook with room for another and two sleeves, the full available sleeve stock
    And the hub has since sold out and the stand is no longer listed for sale
    When the shopper moves the notebook from the wishlist to the cart
    And the cart accepts the change but the confirmation is lost
    Then the notebook remains saved until the move is confirmed
    When the move is retried for the same notebook with the original requested total of two notebooks
    Then the cart contains exactly two notebooks and the notebook is removed from the wishlist
    When the shopper tries to move the sleeve to the cart
    Then the shopper is told that the cart already contains all available sleeve stock
    And the sleeve remains saved and its cart quantity stays at two
    When the shopper tries to move the hub to the cart
    Then the shopper is told that the hub is out of stock
    And the hub remains saved and is not added to the cart
    When the shopper tries to move the stand to the cart
    Then the shopper is told that the stand is no longer available for sale
    And the stand remains saved and is not added to the cart
    When the shopper refreshes the wishlist
    Then the sleeve, hub, and stand are still saved and the notebook is not
