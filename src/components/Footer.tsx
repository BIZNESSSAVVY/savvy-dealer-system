import { Phone } from "lucide-react";
import { Link } from "react-router-dom";
import { usePublicDealer } from "@/contexts/PublicDealerContext";

const Footer = () => {
  const { name: dealerName, phone: dealerPhone } = usePublicDealer();
  const phoneDigits = dealerPhone.replace(/\D/g, "");
  const canCallDealer = phoneDigits.length >= 10 && phoneDigits.length <= 15;
  const phoneLink = dealerPhone.startsWith("+") ? `+${phoneDigits}` : phoneDigits.startsWith("1") ? `+${phoneDigits}` : `+1${phoneDigits}`;

  return (
    <footer className="bg-gradient-to-b from-background to-muted/50 border-t border-border shadow-md">
      <div className="max-w-7xl mx-auto py-8 px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-3 gap-8 text-sm text-muted-foreground">
        {/* Dealership Info */}
        <div>
          <h3 className="text-lg font-semibold text-foreground mb-4">{dealerName || "Dealership"}</h3>
          <p className="mb-2">Browse inventory or contact the dealership for assistance.</p>
        </div>

        {/* Quick Links */}
        <div>
          <h3 className="text-lg font-semibold text-foreground mb-4">Quick Links</h3>
          <ul className="space-y-2">
            <li>
              <Link to="/" className="hover:text-primary transition-colors">
                Home
              </Link>
            </li>
            <li>
              <Link to="/inventory" className="hover:text-primary transition-colors">
                Inventory
              </Link>
            </li>
            <li>
              <Link to="/financing" className="hover:text-primary transition-colors">
                Financing
              </Link>
            </li>
            <li>
              <Link to="/about" className="hover:text-primary transition-colors">
                About
              </Link>
            </li>
            <li>
              <Link to="/contact" className="hover:text-primary transition-colors">
                Contact
              </Link>
            </li>
          </ul>
        </div>

        {/* Contact Info */}
        <div>
          <h3 className="text-lg font-semibold text-foreground mb-4">Contact Us</h3>
          <p className="flex items-center mb-2">
            <span className="bg-primary/10 w-8 h-8 rounded-full flex items-center justify-center mr-2">
              <Phone className="h-4 w-4 text-primary" />
            </span>
            {canCallDealer
              ? <a href={`tel:${phoneLink}`}>{dealerPhone}</a>
              : "Phone number not configured"}
          </p>
          <p className="text-muted-foreground mt-4">
            &copy; {new Date().getFullYear()} {dealerName || "Dealership"}. All rights reserved.
          </p>
        </div>
      </div>

      {/* Bottom Gradient Bar */}
      <div className="bg-gradient-primary text-center py-3 text-sm font-medium text-automotive-gold shadow-inner">
        Powered by{" "}
        <a
          href="https://savvyordersystems.com"
          target="_blank"
          rel="noopener noreferrer"
          className="text-white hover:text-automotive-gold transition-colors font-semibold"
        >
          Savvy OS
        </a>
      </div>
    </footer>
  );
};

export default Footer;
