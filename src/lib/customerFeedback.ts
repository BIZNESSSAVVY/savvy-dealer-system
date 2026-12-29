import { functionsBaseUrl } from "@/firebaseConfig";

export interface FeedbackDetails {
  saleId: string;
  dealerName: string;
  googleReviewUrl: string;
  vehicle: string;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Feedback request failed.");
  return data as T;
}

export function getFeedbackDetails(dealerId: string, token: string): Promise<FeedbackDetails> {
  const query = new URLSearchParams({ dealerId, token });
  return request<FeedbackDetails>(`${functionsBaseUrl}/getFeedbackDetails?${query}`);
}

export function submitCustomerFeedback(input: {
  dealerId: string;
  saleId: string;
  token: string;
  sentiment: "positive" | "neutral" | "negative";
  feedbackText: string;
}): Promise<{ success: boolean; smsSent: boolean }> {
  return request<{ success: boolean; smsSent: boolean }>(`${functionsBaseUrl}/submitCustomerFeedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input)
  });
}
