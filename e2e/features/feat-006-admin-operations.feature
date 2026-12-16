Feature: FEAT-006 Admin Operations

  @FEAT-006 @FAC-001
  Scenario: Staff publish a listing and shoppers see subsequent changes
    Given an authorized staff member can add listings and use approved product images
    And a signed-in shopper can browse the storefront
    When the staff member creates and publishes a Cedar Travel Sleeve at $40.00 for screens up to 14 inches with 4 in stock
    And the staff member uploads a blue product image
    Then the storefront shows the sleeve at $40.00 with a 14-inch maximum screen size, the blue image, and 4 available
    When the staff member changes the price to $45.00, the maximum screen size to 15 inches, and the stock to 2
    And the staff member replaces the product image with a plum product image
    Then the storefront shows $45.00, the 15-inch maximum screen size, the plum image instead of the blue image, and 2 available
    And the shopper can add the sleeve to their cart
    When the staff member sets the stock to zero and the shopper revisits the listing
    Then the storefront shows the sleeve as out of stock and the shopper cannot add another unit or complete a purchase of it

  @FEAT-006 @FAC-002
  Scenario: Staff correct invalid values and remove a listing without changing a receipt
    Given a shopper's saved receipt lists two Cedar Travel Hubs at $25.00 each and one Cedar Sleeve at $35.00 for a total of $85.00
    And the Cedar Travel Hub appears in accessory browsing, search, and compatible recommendations for the Cedar Studio Laptop
    When an authorized staff member tries to save a negative price and negative stock for the hub
    Then the price and stock fields each explain that negative values are not allowed
    And the invalid values are not saved
    When the staff member saves the hub at $28.00 with 3 in stock
    Then shoppers can see the new price and stock
    When the staff member confirms unpublishing the hub
    Then the hub no longer appears in accessory browsing, search, or compatible recommendations for the Cedar Studio Laptop
    And the shopper's saved receipt still shows the original items, quantities, prices, and $85.00 total

  @FEAT-006 @FAC-003
  Scenario: Staff advance an order one stage at a time
    Given an authorized staff member can view simulated orders
    And a simulated order for two Cedar Travel Hubs and one Cedar Sleeve is Placed
    When the staff member opens that order
    Then the order shows both items with their quantities, the $85.00 total, and the fictional delivery details Alex Example, 60 Fictional Way, Exampleville, 00006
    And the order shows Placed with Packed as the only standard next stage
    When the staff member advances the order to Packed
    Then the order shows Packed with Shipped as the only standard next stage
    When the staff member advances the order to Shipped
    Then the order shows Shipped with Delivered as the only standard next stage
    When the staff member advances the order to Delivered
    Then the order shows Delivered and no further standard advance is available

  @FEAT-006 @FAC-004
  Scenario: An explained correction updates tracking and leaves a staff record
    Given a shopper's order for one Cedar Sleeve shows Packed even though the update was premature
    And another order already has a recorded correction
    When an authorized staff member tries to correct the sleeve order to Placed without choosing a reason
    Then the reason field asks for a reason, the order remains Packed, and no correction is recorded for it
    When the staff member chooses “Reversed a premature update” and saves the correction
    Then the staff correction history records Packed as the previous status, Placed as the corrected status, and “Reversed a premature update” as the reason
    And the other order's correction is unchanged
    When the shopper opens tracking for the sleeve order
    Then the shopper sees Placed as its current status

  @FEAT-006 @FAC-005
  Scenario: Sales analytics are not offered unless enabled
    Given simulated sales analytics are not enabled for the pilot
    When an authorized staff member opens the admin dashboard
    Then the dashboard does not offer a sales analytics view

  @FEAT-006 @FAC-005
  Scenario: Optional analytics reconcile successful simulated purchases
    Given simulated sales analytics are explicitly enabled with an approved ranking and inventory policy
    And four simulated purchases were placed with final totals of $85.00, $35.00, $785.00, and $25.00, while another attempt was declined
    And the approved ranking uses units sold with product name breaking ties
    And the approved low-stock rule includes published listings with 2 or fewer units, including zero
    When an authorized staff member views the sales dashboard
    Then the figures are labeled simulated and show 4 orders and $930.00 in revenue, excluding the declined attempt
    And the best sellers are Cedar Sleeve, Cedar Travel Hub, and Cedar Studio Laptop in that order
    And low stock lists Cedar Sleeve and Cedar Travel Hub only, omitting the unpublished listing
