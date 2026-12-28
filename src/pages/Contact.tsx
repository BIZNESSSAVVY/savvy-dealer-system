import { useState } from "react";
import { Globe, Phone, Clock, Mail, MessageCircle, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebaseConfig";
import { usePublicDealer } from "@/contexts/PublicDealerContext";

const Contact = () => {
  const { dealerId: publicDealerId, name: dealerName, phone: dealerPhone, websiteUrl } = usePublicDealer();
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    phone: "",
    subject: "",
    message: "",
    preferredContact: ""
  });
  const [showScheduleForm, setShowScheduleForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [textConsent, setTextConsent] = useState(false);
  const [submitStatus, setSubmitStatus] = useState({ type: "", message: "" });

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitStatus({ type: "", message: "" });

    try {
      if (!publicDealerId) throw new Error("This dealership website has not been configured yet.");
      const submitRequest = httpsCallable<
        { name: string; email: string; phone: string; subject: string; message: string; preferredContact: string; dealerId: string; textConsentAcknowledged: boolean },
        { submissionId: string; notificationsSent: boolean }
      >(functions, "submitContactRequest");
      const result = await submitRequest({
        ...formData,
        dealerId: publicDealerId,
        textConsentAcknowledged: textConsent
      });
      const notificationsSent = result.data.notificationsSent;

      setSubmitStatus({
        type: "success",
        message: notificationsSent === false
          ? "Your message was saved, but the dealership notification could not be confirmed. The team will review it in the dashboard."
          : "Thank you! Your message has been sent successfully. We'll get back to you soon."
      });

      setFormData({
        name: "",
        email: "",
        phone: "",
        subject: "",
        message: "",
        preferredContact: ""
      });
      setTextConsent(false);

      if (showScheduleForm) setShowScheduleForm(false);

    } catch (error) {
      console.error("Error: ", error);
      setSubmitStatus({
        type: "error",
        message: "Sorry, there was an error submitting your message. Please try again or call us directly."
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleInputChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleCallNow = () => {
    if (!canCallDealer) return;
    const digits = dealerPhone.replace(/\D/g, "");
    const phone = dealerPhone.startsWith("+") ? `+${digits}` : digits.startsWith("1") ? `+${digits}` : `+1${digits}`;
    window.location.href = `tel:${phone}`;
  };
  const dealerPhoneDigits = dealerPhone.replace(/\D/g, "");
  const canCallDealer = dealerPhoneDigits.length >= 10 && dealerPhoneDigits.length <= 15;

  const handleStartChat = () => {
    console.log("Chatbot trigger dispatched");
    window.dispatchEvent(new CustomEvent('toggleChatbot'));
  };

  const handleScheduleNow = () => {
    console.log("Schedule form opened");
    setShowScheduleForm(true);
    setFormData(prev => ({
      ...prev,
      subject: "test-drive",
      message: "I would like to schedule a visit."
    }));
    setTimeout(() => {
      const form = document.getElementById('contact-form');
      if (form) {
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 100);
  };

  return (
    <div className="min-h-screen py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="text-center mb-12">
          <h1 className="text-4xl md:text-5xl font-bold text-foreground mb-4">
            Contact {dealerName || "the dealership"}
          </h1>
          <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
            Get in touch with us today. We're here to help you find your perfect vehicle 
            or answer any questions you may have.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Contact Information */}
          <div className="lg:col-span-1 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center">
                  <Phone className="h-5 w-5 mr-2 text-primary" />
                  Call Us
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <p className="text-lg font-semibold">{dealerPhone || "Phone number not configured"}</p>
                  <p className="text-sm text-muted-foreground">Sales & General Inquiries</p>
                </div>
                <Button variant="default" className="w-full mt-4" onClick={handleCallNow} disabled={!canCallDealer}>
                  <Phone className="h-4 w-4 mr-2" />
                  Call Now
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center">
                  <Globe className="h-5 w-5 mr-2 text-primary" />
                  Dealership Website
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <p className="font-semibold">{dealerName || "Visit the dealership website"}</p>
                  {websiteUrl
                    ? <a href={websiteUrl} target="_blank" rel="noopener noreferrer" className="underline">{websiteUrl}</a>
                    : <p className="text-sm text-muted-foreground">Website not configured.</p>}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center">
                  <Clock className="h-5 w-5 mr-2 text-primary" />
                  Hours of Operation
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Please call the dealership to confirm current hours.</p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center">
                  <Mail className="h-5 w-5 mr-2 text-primary" />
                  Email Us
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Send your message using the contact form and the dealership will follow up.</p>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Contact Form */}
          <div className="lg:col-span-2">
            <Card id="contact-form">
              <CardHeader>
                <CardTitle className="flex items-center">
                  <MessageCircle className="h-5 w-5 mr-2 text-primary" />
                  {showScheduleForm ? "Schedule a Visit" : "Send Us a Message"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSubmit} className="space-y-6">
                  {submitStatus.message && (
                    <div className={`p-4 rounded-lg ${
                      submitStatus.type === "success" 
                        ? "bg-green-50 text-green-800 border border-green-200" 
                        : "bg-red-50 text-red-800 border border-red-200"
                    }`}>
                      {submitStatus.message}
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="name">Full Name *</Label>
                      <Input
                        id="name"
                        required
                        value={formData.name}
                        onChange={(e) => handleInputChange("name", e.target.value)}
                        placeholder="Your full name"
                      />
                    </div>
                    <div>
                      <Label htmlFor="email">Email Address *</Label>
                      <Input
                        id="email"
                        type="email"
                        required
                        value={formData.email}
                        onChange={(e) => handleInputChange("email", e.target.value)}
                        placeholder="your@email.com"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="phone">Phone Number</Label>
                      <Input
                        id="phone"
                        value={formData.phone}
                        onChange={(e) => handleInputChange("phone", e.target.value)}
                        placeholder="(555) 123-4566"
                      />
                    </div>
                    <div>
                      <Label htmlFor="preferred-contact">Preferred Contact Method</Label>
                      <Select value={formData.preferredContact} onValueChange={(value) => handleInputChange("preferredContact", value)}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select preference" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="phone">Phone</SelectItem>
                          <SelectItem value="email">Email</SelectItem>
                          <SelectItem value="text">Text Message</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  {formData.preferredContact === "text" && (
                    <div className="flex items-start gap-3 rounded-md border p-3">
                      <Checkbox id="contact-text-consent" checked={textConsent} onCheckedChange={(checked) => setTextConsent(checked === true)} />
                      <Label htmlFor="contact-text-consent" className="text-sm leading-5">
                        I agree to receive text messages from the dealership about this inquiry. Consent is not a condition of purchase. Message frequency varies; message and data rates may apply. Reply STOP to opt out.
                      </Label>
                    </div>
                  )}

                  <div>
                    <Label htmlFor="subject">Subject *</Label>
                    <Select value={formData.subject} onValueChange={(value) => handleInputChange("subject", value)}>
                      <SelectTrigger>
                        <SelectValue placeholder="What can we help you with?" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="general">General Inquiry</SelectItem>
                        <SelectItem value="vehicle">Vehicle Question</SelectItem>
                        <SelectItem value="financing">Financing Options</SelectItem>
                        <SelectItem value="test-drive">Schedule Test Drive</SelectItem>
                        <SelectItem value="trade-in">Trade-in Evaluation</SelectItem>
                        <SelectItem value="service">Service Department</SelectItem>
                        <SelectItem value="other">Other</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="message">Message *</Label>
                    <Textarea
                      id="message"
                      required
                      value={formData.message}
                      onChange={(e) => handleInputChange("message", e.target.value)}
                      placeholder="Tell us how we can help you..."
                      rows={6}
                    />
                  </div>

                  {!showScheduleForm && (
                    <div className="flex flex-col sm:flex-row gap-4">
                      <Button type="submit" variant="default" size="lg" className="flex-1" disabled={isSubmitting}>
                        {isSubmitting ? "Sending..." : "Send Message"}
                      </Button>
                      <Button type="button" variant="outline" size="lg" className="flex-1" onClick={handleCallNow} disabled={!canCallDealer}>
                        Call Instead
                      </Button>
                    </div>
                  )}
                  {showScheduleForm && (
                    <Button type="submit" variant="default" size="lg" className="w-full" disabled={isSubmitting}>
                      {isSubmitting ? "Scheduling..." : "Schedule Visit"}
                    </Button>
                  )}
                </form>
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Quick Actions */}
        <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6">
          <Card className="text-center hover:shadow-hover transition-shadow">
            <CardContent className="p-8">
              <Phone className="h-12 w-12 text-primary mx-auto mb-4" />
              <h3 className="text-xl font-semibold mb-2">Call for Immediate Assistance</h3>
              <p className="text-muted-foreground mb-4">Speak directly with our sales team</p>
              <Button variant="default" className="w-full" onClick={handleCallNow} disabled={!canCallDealer}>
                {dealerPhone || "Phone number not configured"}
              </Button>
            </CardContent>
          </Card>

          <Card className="text-center hover:shadow-hover transition-shadow">
            <CardContent className="p-8">
              <FileText className="h-12 w-12 text-primary mx-auto mb-4" />
              <h3 className="text-xl font-semibold mb-2">Apply for Financing</h3>
              <p className="text-muted-foreground mb-4">Start your financing application online</p>
              <Button variant="secondary" className="w-full">
                <a href="/financing">Apply for Financing</a>
              </Button>
            </CardContent>
          </Card>

          <Card className="text-center hover:shadow-hover transition-shadow">
            <CardContent className="p-8">
              <Clock className="h-12 w-12 text-primary mx-auto mb-4" />
              <h3 className="text-xl font-semibold mb-2">Schedule Visit</h3>
              <p className="text-muted-foreground mb-4">Book an appointment at your convenience</p>
              <Button variant="outline" className="w-full" onClick={handleScheduleNow}>
                Schedule Now
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
};

export default Contact;