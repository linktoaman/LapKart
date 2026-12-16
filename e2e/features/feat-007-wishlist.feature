Feature: FEAT-007 Wishlist

  @FEAT-007 @FAC-001
  Scenario: Saved laptops and accessories persist across sign-in and can be removed
    Given Wishlist has been approved for the pilot and is enabled
    And a signed-in shopper has an empty wishlist
    And the catalog offers an Alderfield Notebook and an Alderfield Sleeve
    When the shopper saves the notebook and the sleeve, signs out, and signs back in to the same account
    Then both the notebook and the sleeve are still in the shopper's wishlist
    When the shopper removes the sleeve from the wishlist
    Then only the notebook remains in the wishlist

  @FEAT-007 @FAC-002
  Scenario: A move adds one unit, but unavailable items and stock limits prevent moves
    Given Wishlist has been approved for the pilot and is enabled
    And a signed-in shopper has saved an Alderfield Notebook, an Alderfield Sleeve, an Alderfield Hub, and an Alderfield Stand
    And the cart contains one notebook with room for another and two sleeves, the full available sleeve stock
    And the hub is out of stock and the stand is no longer listed for sale
    When the shopper moves the notebook from the wishlist to the cart
    Then the cart contains two notebooks and the notebook is removed from the wishlist
    When the shopper tries to move the sleeve to the cart
    Then the shopper is told that the cart already contains all available sleeve stock
    And the sleeve remains saved and its cart quantity stays at two
    When the shopper tries to move the hub to the cart
    Then the shopper is told that the hub is out of stock
    And the hub remains saved and is not added to the cart
    When the shopper tries to move the stand to the cart
    Then the shopper is told that the stand is no longer available for sale
    And the stand remains saved and is not added to the cart
