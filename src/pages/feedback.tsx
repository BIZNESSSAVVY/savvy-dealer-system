import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { usePublicDealer } from '@/contexts/PublicDealerContext';
import { getFeedbackDetails, submitCustomerFeedback } from '@/lib/customerFeedback';

// Your dealership info - CHANGE THESE!

// Define types
interface VehicleData {
  id: string;
  dealerName: string;
  googleReviewUrl: string;
  vehicle: string;
}

const Feedback: React.FC = () => {
  const { dealerId: resolvedDealerId, loading: dealerLoading } = usePublicDealer();
  const params = useParams<{ token?: string }>();
  const navigate = useNavigate();
  
  // Get token from URL params or query string
  const searchParams = new URLSearchParams(window.location.search);
  const token = params.token || searchParams.get('token');

  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [vehicleData, setVehicleData] = useState<VehicleData | null>(null);
  const [step, setStep] = useState<'sentiment' | 'feedback' | 'complete'>('sentiment');
  const [sentiment, setSentiment] = useState<'positive' | 'neutral' | 'negative' | ''>('');
  const [feedbackText, setFeedbackText] = useState<string>('');
  const [error, setError] = useState<string>('');

  const dealerId = new URLSearchParams(window.location.search).get('dealerId') || resolvedDealerId || '';
  const dealerDisplayName = vehicleData?.dealerName || "the dealership";
  const vehicleDisplayName = vehicleData?.vehicle || "your vehicle";

  // Validate the one-time link through the server; never expose raw sale documents to the public.
  useEffect(() => {
    let active = true;
    async function validateToken() {
      if (dealerLoading && !new URLSearchParams(window.location.search).get('dealerId')) return;
      if (!token || !dealerId) {
        setError(!token ? 'No feedback token provided' : 'This feedback link is missing its dealership reference.');
        setLoading(false);
        return;
      }
      try {
        setLoading(true);
        const details = await getFeedbackDetails(dealerId, token);
        if (active) setVehicleData({
          id: details.saleId,
          dealerName: details.dealerName,
          googleReviewUrl: details.googleReviewUrl,
          vehicle: details.vehicle
        });
      } catch (error) {
        if (active) setError(error instanceof Error ? error.message : 'Unable to load feedback form');
      } finally {
        if (active) setLoading(false);
      }
    }
    validateToken();
    return () => { active = false; };
  }, [token, dealerId, dealerLoading]);

  const handleSentimentSelect = (selectedSentiment: 'positive' | 'neutral' | 'negative') => {
    setSentiment(selectedSentiment);
    if (selectedSentiment === 'positive') {
      handlePositiveFeedback();
    } else {
      setStep('feedback');
    }
  };

  const handlePositiveFeedback = async () => {
    if (!vehicleData || !dealerId || !token) return;
    try {
      setSubmitting(true);
      await submitCustomerFeedback({
        dealerId,
        saleId: vehicleData.id,
        token,
        sentiment: 'positive',
        feedbackText: ''
      });
      setStep("complete");
      setSubmitting(false);
    } catch (error) {
      console.error('Positive feedback submission failed:', error);
      alert(error instanceof Error ? error.message : 'Unable to save feedback. Please try again.');
      setSubmitting(false);
    }
  };

  const handleSubmitFeedback = async () => {
    if (!feedbackText.trim()) {
      alert('Please share your experience to help us improve');
      return;
    }
    if (!vehicleData || !dealerId || !token || !sentiment) return;
    try {
      setSubmitting(true);
      await submitCustomerFeedback({
        dealerId,
        saleId: vehicleData.id,
        token,
        sentiment: sentiment as 'neutral' | 'negative',
        feedbackText
      });
      setStep('complete');
    } catch (error) {
      console.error('Feedback submission failed:', error);
      alert(error instanceof Error ? error.message : 'Unable to submit feedback. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  // 5. RENDER LOADING/ERROR STATES
  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-lg w-full max-w-md">
          <div className="p-6">
            <div className="flex flex-col items-center justify-center space-y-4 py-8">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
              <p className="text-lg font-medium">Loading feedback form...</p>
              <p className="text-sm text-gray-500">Validating your link</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-lg shadow-lg w-full max-w-md">
          <div className="border-b p-6">
            <h2 className="text-2xl font-bold flex items-center gap-2 text-red-600">
              <span className="text-2xl">⚠️</span> Unable to Load Form
            </h2>
          </div>
          <div className="p-6">
            <p className="text-gray-600">{error}</p>
            <button 
              onClick={() => navigate('/')}
              className="w-full mt-4 bg-blue-600 text-white px-4 py-2 rounded font-medium hover:bg-blue-700 transition"
            >
              Return to Homepage
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 6. MAIN RENDER
  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-lg w-full max-w-lg">
        <div className="border-b p-6 text-center">
          <h2 className="text-2xl font-bold">
            {step === 'sentiment' ? 'How was your experience?' : 
             step === 'feedback' ? 'Help us improve' :
             'Thank you for your feedback'}
          </h2>
          <p className="text-gray-600 mt-2">
            {step === 'sentiment' && vehicleData && 
              `with your ${vehicleDisplayName} from ${dealerDisplayName}`}
            {step === 'feedback' && 
              'Please share details so we can make it right'}
            {step === 'complete' && 
              'We appreciate your honesty and will address your concerns'}
          </p>
        </div>

        <div className="p-6">
          {/* STEP 1: SENTIMENT SELECTION */}
          {step === 'sentiment' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* VERY HAPPY */}
                <button
                  onClick={() => handleSentimentSelect('positive')}
                  className="flex flex-col items-center justify-between rounded-lg border-2 border-gray-200 p-4 hover:border-green-500 hover:bg-green-50 transition cursor-pointer"
                >
                  <span className="text-4xl">👍</span>
                  <span className="font-semibold mt-2">Very Happy</span>
                  <span className="text-sm text-gray-500 text-center mt-2">
                    Share your 5-star experience on Google
                  </span>
                </button>

                {/* NEUTRAL */}
                <button
                  onClick={() => handleSentimentSelect('neutral')}
                  className="flex flex-col items-center justify-between rounded-lg border-2 border-gray-200 p-4 hover:border-yellow-500 hover:bg-yellow-50 transition cursor-pointer"
                >
                  <span className="text-4xl">😐</span>
                  <span className="font-semibold mt-2">Neutral / Okay</span>
                  <span className="text-sm text-gray-500 text-center mt-2">
                    Share private feedback to help us improve
                  </span>
                </button>

                {/* BAD EXPERIENCE */}
                <button
                  onClick={() => handleSentimentSelect('negative')}
                  className="flex flex-col items-center justify-between rounded-lg border-2 border-gray-200 p-4 hover:border-red-500 hover:bg-red-50 transition cursor-pointer"
                >
                  <span className="text-4xl">👎</span>
                  <span className="font-semibold mt-2">Needs Improvement</span>
                  <span className="text-sm text-gray-500 text-center mt-2">
                    Tell us what went wrong (manager will contact you)
                  </span>
                </button>
              </div>

              <div className="text-center text-sm text-gray-500">
                <p>Your honest feedback helps us serve you better</p>
              </div>
            </div>
          )}

          {vehicleData.googleReviewUrl && /^https:\/\//i.test(vehicleData.googleReviewUrl) && (
            <div className="rounded border border-blue-200 bg-blue-50 p-4 text-left">
              <p className="font-medium text-blue-900">Would you also like to share a public review?</p>
              <p className="mt-1 text-sm text-blue-800">Every customer is welcome to leave an honest review, regardless of their experience.</p>
              <a
                href={vehicleData.googleReviewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-block rounded bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700"
              >
                Leave an honest Google review
              </a>
            </div>
          )}

          {/* STEP 2: OPTIONAL PRIVATE FEEDBACK FOR NEUTRAL OR NEGATIVE RATINGS */}
          {step === 'feedback' && (
            <div className="space-y-6">
              <div className={`p-4 rounded border ${sentiment === 'negative' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-yellow-50 border-yellow-200 text-yellow-800'}`}>
                <div className="flex items-start gap-3">
                  <span className="text-2xl">⚠️</span>
                  <div>
                    <p className="font-medium">
                      {sentiment === 'negative' ? 'We sincerely apologize' : 'Thanks for being honest'}
                    </p>
                    <p className="text-sm mt-1">
                      {sentiment === 'negative'
                          ? 'Please share what happened. Our manager will review your feedback.'
                          : 'What could we have done better? We value your input.'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Your experience:
                </label>
                <textarea
                  placeholder={
                    sentiment === 'negative' 
                      ? "What went wrong? We want to make this right..."
                      : "What could we improve? Your suggestions help us..."
                  }
                  value={feedbackText}
                  onChange={(e) => setFeedbackText(e.target.value)}
                  disabled={submitting}
                  className="w-full border rounded p-3 min-h-[150px]"
                />
              </div>

              <div className="flex gap-3">
                <button
                  onClick={() => setStep('sentiment')}
                  disabled={submitting}
                  className="flex-1 border border-gray-300 text-gray-700 px-4 py-2 rounded font-medium hover:bg-gray-50 transition disabled:opacity-50"
                >
                  Back
                </button>
                <button
                  onClick={handleSubmitFeedback}
                  disabled={submitting || !feedbackText.trim()}
                  className="flex-1 bg-blue-600 text-white px-4 py-2 rounded font-medium hover:bg-blue-700 transition disabled:opacity-50"
                >
                  {submitting ? 'Submitting...' : 'Submit Feedback'}
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: COMPLETION */}
          {step === 'complete' && (
            <div className="space-y-6 text-center">
              <div className="flex justify-center">
                <span className="text-6xl">✅</span>
              </div>

              <div className="space-y-3">
                <h3 className="text-xl font-semibold">Thank You for Your Feedback</h3>
                
                {sentiment === 'negative' ? (
                  <>
                    <div className="p-4 bg-red-50 rounded border border-red-200 text-left">
                      <p className="font-medium text-red-800">⚠️ Feedback Sent to Management</p>
                      <p className="text-sm text-red-700 mt-1">
                        The management team at <strong>{dealerDisplayName}</strong> has received your feedback and will review it.
                      </p>
                    </div>
                    <p className="text-gray-600">
                      We take your concerns seriously and will work to resolve this immediately.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="p-4 bg-green-50 rounded border border-green-200 text-left">
                      <p className="font-medium text-green-800">{sentiment === "positive" ? "Thank You for Your Positive Feedback" : "📝 Feedback Received"}</p>
                      <p className="text-sm text-green-700 mt-1">
                        {sentiment === 'positive' ? 'We appreciate your business and are glad you had a positive experience.' : "Your suggestions have been forwarded to our management team for review. We'll use your input to improve our service."}
                      </p>
                    </div>
                    <p className="text-gray-600">
                      Your honest feedback helps us serve our customers better.
                    </p>
                  </>
                )}

                <div className="pt-4">
                  <button
                    onClick={() => navigate('/')}
                    className="w-full bg-blue-600 text-white px-4 py-2 rounded font-medium hover:bg-blue-700 transition"
                  >
                    Return to {dealerDisplayName} Website
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* FOOTER */}
        <div className="px-6 pb-6 pt-4 border-t text-center">
          <p className="text-xs text-gray-500">
            {step !== 'complete' && 'Your feedback is confidential and only shared with our management team.'}
            {dealerDisplayName} • Thank you for your feedback
          </p>
        </div>
      </div>
    </div>
  );
};

export default Feedback;