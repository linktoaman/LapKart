Feature: FEAT-000 Application Foundation

  @FEAT-000 @FAC-001
  Scenario: A client checks whether the application is running
    Given the application is running
    When a client sends a GET request to the health endpoint
    Then the response has HTTP status 200
    And the JSON response reports status "ok"
