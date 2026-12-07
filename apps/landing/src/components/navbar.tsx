'use client';

import { useState, useEffect } from 'react';
import { Menu, X } from 'lucide-react';
import { Button } from '@performa-ai/ui/components/button';
import { cn } from '@performa-ai/ui/lib/utils';
import { RenovixLogo } from '@/components/renovix-logo';

const navLinks = [
  { href: '#services', label: 'Features' },
  { href: '#agents', label: 'AI Agents' },
  { href: '#models', label: 'Models' },
  { href: '#pricing', label: 'Pricing' },
  { href: '#use-cases', label: 'Use Cases' },
];

export function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', onScroll);
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={cn(
        'fixed top-0 right-0 left-0 z-50 transition-all duration-300',
        scrolled
          ? 'border-b border-gray-800 bg-gray-950/80 backdrop-blur-xl'
          : 'bg-transparent'
      )}
    >
      <nav className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
        {/* Logo */}
        <a href="/" className="flex items-center gap-2">
          <RenovixLogo tone="on-dark" size={32} />
        </a>

        {/* Desktop links */}
        <div className="hidden items-center gap-8 md:flex">
          {navLinks.map((link) => (
            <a
              key={link.label}
              href={link.href}
              className="text-sm text-gray-400 transition-colors hover:text-white"
            >
              {link.label}
            </a>
          ))}
        </div>

        {/* CTA */}
        <div className="hidden items-center gap-3 md:flex">
          <a
            href={`${process.env.NEXT_PUBLIC_CHAT_URL}/login`}
            className="text-sm font-medium text-gray-300 transition-colors hover:text-white"
          >
            Sign In
          </a>
          <Button asChild className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-indigo-500 h-auto whitespace-normal">
            <a href={process.env.NEXT_PUBLIC_CHAT_URL}>
              Get Started
            </a>
          </Button>
        </div>

        {/* Mobile toggle */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setMobileOpen(!mobileOpen)}
          className="size-auto text-gray-400 hover:bg-transparent hover:text-gray-400 md:hidden"
          aria-label="Toggle menu"
        >
          {mobileOpen ? <X className="size-6" /> : <Menu className="size-6" />}
        </Button>
      </nav>

      {/* Mobile menu */}
      {mobileOpen && (
        <div className="border-t border-gray-800 bg-gray-950/95 backdrop-blur-xl md:hidden">
          <div className="flex flex-col gap-4 px-6 py-6">
            {navLinks.map((link) => (
              <a
                key={link.label}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="text-sm text-gray-400 transition-colors hover:text-white"
              >
                {link.label}
              </a>
            ))}
            <hr className="border-gray-800" />
            <a href={`${process.env.NEXT_PUBLIC_CHAT_URL}/login`} className="text-sm font-medium text-gray-300">
              Sign In
            </a>
            <Button asChild className="rounded-lg bg-indigo-600 px-4 py-2 text-center text-sm font-semibold text-white h-auto whitespace-normal hover:bg-indigo-600">
              <a href={process.env.NEXT_PUBLIC_CHAT_URL}>
                Get Started
              </a>
            </Button>
          </div>
        </div>
      )}
    </header>
  );
}
