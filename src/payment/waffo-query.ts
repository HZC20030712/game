// Verified against Waffo's live GraphQL schema. Its SDK guide uses ID!, but
// subscriptionOrder actually accepts String!. Keep the sandbox contract check
// on this same query so documentation drift cannot silently break webhooks.
export const WAFFO_SUBSCRIPTION_QUERY = `query ($id: String!) {
  subscriptionOrder(id: $id) {
    id status billingPeriod currentPeriodStart currentPeriodEnd
    changeOriginOrderId supersededByOrderId
    merchantProvidedBuyerIdentity orderMerchantExternalId
    subscriptionProduct { id }
    payments { refundStatus }
  }
}`;
