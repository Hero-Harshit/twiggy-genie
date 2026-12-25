import { NextResponse } from 'next/server';
import { getCityCoords } from '@twiggy/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface SuggestionChip {
  label: string;
  prompt: string;
}

function getIstHour(): number {
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    hour12: false,
  }).format(new Date());
  return Number(formatted) % 24;
}

function describeWeatherCode(code: number): { label: string; isRainy: boolean; isHot: boolean } {
  const rainy = code >= 51 && code <= 99;
  if (rainy) return { label: 'Rainy', isRainy: true, isHot: false };
  if (code === 0) return { label: 'Clear', isRainy: false, isHot: false };
  if (code >= 1 && code <= 3) return { label: 'Cloudy', isRainy: false, isHot: false };
  if (code >= 45 && code <= 48) return { label: 'Foggy', isRainy: false, isHot: false };
  return { label: 'Pleasant', isRainy: false, isHot: false };
}

function getTimeSlot(hour: number): { slot: string; label: string } {
  if (hour >= 5 && hour < 11) return { slot: 'breakfast', label: 'Morning' };
  if (hour >= 11 && hour < 16) return { slot: 'lunch', label: 'Afternoon' };
  if (hour >= 16 && hour < 19) return { slot: 'snacks', label: 'Evening' };
  if (hour >= 19 && hour < 23) return { slot: 'dinner', label: 'Dinner' };
  return { slot: 'late_night', label: 'Late night' };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const city = searchParams.get('city')?.trim() || 'Bengaluru';
  const coords = getCityCoords(city);
  const hour = getIstHour();
  const { slot, label: timeLabel } = getTimeSlot(hour);

  let tempC: number | null = null;
  let weatherLabel = 'Pleasant';
  let isRainy = false;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}&current=temperature_2m,weather_code&timezone=Asia%2FKolkata`;
    const res = await fetch(url, { signal: controller.signal, next: { revalidate: 600 } });
    clearTimeout(timeout);
    if (res.ok) {
      const data = (await res.json()) as {
        current?: { temperature_2m?: number; weather_code?: number };
      };
      if (typeof data.current?.temperature_2m === 'number') {
        tempC = Math.round(data.current.temperature_2m);
      }
      if (typeof data.current?.weather_code === 'number') {
        const w = describeWeatherCode(data.current.weather_code);
        weatherLabel = w.label;
        isRainy = w.isRainy;
      }
    }
  } catch {
    // Graceful time-only fallback if Open-Meteo is unreachable.
  }

  const suggestions: SuggestionChip[] = [];

  if (isRainy) {
    suggestions.push({
      label: `Rainy ${timeLabel.toLowerCase()} · hot spicy street food`,
      prompt: 'Order something hot and spicy street food under ₹300',
    });
  } else if (tempC !== null && tempC >= 31) {
    suggestions.push({
      label: `Warm ${tempC}°C · chilled dessert under ₹200`,
      prompt: 'Show me a refreshing dessert under ₹200',
    });
  }

  if (slot === 'breakfast') {
    suggestions.push({
      label: 'Light South Indian breakfast',
      prompt: 'Find a light South Indian breakfast under ₹250',
    });
  } else if (slot === 'lunch') {
    suggestions.push({
      label: 'Quick lunch under 30 min',
      prompt: 'Find a quick lunch under ₹350 that arrives in 30 minutes',
    });
  } else if (slot === 'snacks') {
    suggestions.push({
      label: 'Evening chaat & snacks',
      prompt: 'Suggest spicy evening snacks under ₹250',
    });
  } else if (slot === 'dinner') {
    suggestions.push({
      label: 'Top-rated dinner near you',
      prompt: 'Order a top-rated dinner under ₹400',
    });
  } else {
    suggestions.push({
      label: 'Late-night quick bite',
      prompt: 'Show open restaurants with quick dishes under ₹300',
    });
  }

  // Always add one Hinglish quick-try chip
  suggestions.push({
    label: 'Hinglish · spicy veg 300 ke andar',
    prompt: 'kuch spicy veg dikhao 300 ke andar, peanut mat daalna',
  });

  return NextResponse.json({
    city,
    slot,
    timeLabel,
    tempC,
    weatherLabel,
    isRainy,
    suggestions: suggestions.slice(0, 3),
  });
}
