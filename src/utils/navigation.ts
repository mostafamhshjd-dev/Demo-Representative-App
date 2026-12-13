import type { Language } from '../types/courier';
import { calculateHaversineKm } from './geo';

export type NavManeuverKind =
  | 'straight'
  | 'right'
  | 'left'
  | 'slight_right'
  | 'slight_left'
  | 'sharp_right'
  | 'sharp_left'
  | 'uturn'
  | 'roundabout'
  | 'arrive';

export interface NavStep {
  index: number;
  maneuverType: string;
  modifier?: string;
  kind: NavManeuverKind;
  streetName: string;
  distanceMeters: number;
  durationSec: number;
  location: [number, number]; // [lat, lng]
  exitNumber?: number;
  /** Route distance (meters) from this maneuver's location to the destination */
  remainingFromHereToEndMeters: number;
  /** Route duration (seconds) from this maneuver's location to the destination */
  remainingDurationFromHereSec: number;
}

export interface RouteProgressAnalysis {
  /** Shortest perpendicular distance in meters from courier to the active route polyline */
  offRouteMeters: number;
  /** Remaining distance in km along the polyline from the projected point to the destination */
  remainingKm: number;
  /** Progress fraction 0..1 along the polyline */
  progressFraction: number;
  /** Closest segment start index */
  closestSegmentIndex: number;
}

export interface ActiveTurnState {
  stepIndex: number;
  kind: NavManeuverKind;
  distToTurnMeters: number;
  streetName: string;
  instruction: string;
  shortDistanceLabel: string;
  /** Stable identifier used to avoid repeating voice prompts */
  announcementKey: string;
}

function classifyManeuver(typeRaw?: string, modifierRaw?: string): NavManeuverKind {
  const type = (typeRaw || '').toLowerCase();
  const mod = (modifierRaw || '').toLowerCase();

  if (type === 'arrive') return 'arrive';
  if (type === 'roundabout' || type === 'rotary' || type === 'exit roundabout' || type === 'exit rotary') {
    return 'roundabout';
  }
  if (mod === 'uturn') return 'uturn';
  if (mod === 'sharp right') return 'sharp_right';
  if (mod === 'sharp left') return 'sharp_left';
  if (mod === 'slight right') return 'slight_right';
  if (mod === 'slight left') return 'slight_left';
  if (mod === 'right') return 'right';
  if (mod === 'left') return 'left';
  return 'straight';
}

/**
 * Parses OSRM `steps=true` leg steps into structured NavStep entries with
 * cumulative remaining distance/duration from each maneuver to the destination.
 */
export function parseOsrmSteps(osrmRoute: any): NavStep[] {
  const legs = Array.isArray(osrmRoute?.legs) ? osrmRoute.legs : [];
  const rawSteps: any[] = [];
  for (const leg of legs) {
    if (Array.isArray(leg?.steps)) {
      rawSteps.push(...leg.steps);
    }
  }
  if (rawSteps.length === 0) return [];

  const parsed: NavStep[] = rawSteps.map((s: any, idx: number) => {
    const loc =
      Array.isArray(s?.maneuver?.location) && s.maneuver.location.length >= 2
        ? ([Number(s.maneuver.location[1]), Number(s.maneuver.location[0])] as [number, number])
        : ([0, 0] as [number, number]);

    const maneuverType = String(s?.maneuver?.type || 'continue');
    const modifier = s?.maneuver?.modifier ? String(s.maneuver.modifier) : undefined;
    const rawName = typeof s?.name === 'string' ? s.name.trim() : '';
    const rawRef = typeof s?.ref === 'string' ? s.ref.trim() : '';
    const streetName = rawName || rawRef || '';
    const exitNumber =
      typeof s?.maneuver?.exit === 'number' && Number.isFinite(s.maneuver.exit)
        ? s.maneuver.exit
        : undefined;

    return {
      index: idx,
      maneuverType,
      modifier,
      kind: classifyManeuver(maneuverType, modifier),
      streetName,
      distanceMeters: Number.isFinite(Number(s?.distance)) ? Math.max(0, Number(s.distance)) : 0,
      durationSec: Number.isFinite(Number(s?.duration)) ? Math.max(0, Number(s.duration)) : 0,
      location: loc,
      exitNumber,
      remainingFromHereToEndMeters: 0,
      remainingDurationFromHereSec: 0,
    };
  });

  // Compute remaining distance & duration from each maneuver location to the end
  let accDist = 0;
  let accDur = 0;
  for (let i = parsed.length - 1; i >= 0; i--) {
    accDist += parsed[i].distanceMeters;
    accDur += parsed[i].durationSec;
    parsed[i].remainingFromHereToEndMeters = accDist;
    parsed[i].remainingDurationFromHereSec = accDur;
  }

  return parsed;
}

/**
 * Projects a GPS point onto the active route polyline using a local flat-earth
 * equirectangular approximation around `lat` (meter-accurate for city navigation).
 * Returns shortest distance off-route (meters) and remaining distance along the polyline (km).
 */
export function analyzeRouteProgress(
  lat: number,
  lng: number,
  coords: [number, number][],
): RouteProgressAnalysis {
  if (!coords || coords.length === 0) {
    return {
      offRouteMeters: 0,
      remainingKm: 0,
      progressFraction: 0,
      closestSegmentIndex: 0,
    };
  }
  if (coords.length === 1) {
    const dKm = calculateHaversineKm(lat, lng, coords[0][0], coords[0][1]);
    return {
      offRouteMeters: dKm * 1000,
      remainingKm: dKm,
      progressFraction: 1,
      closestSegmentIndex: 0,
    };
  }

  const metersPerDegLat = 111_132;
  const metersPerDegLng = 111_320 * Math.max(0.15, Math.cos((lat * Math.PI) / 180));

  const segLengths = new Array<number>(coords.length - 1);
  let totalMeters = 0;

  let bestDistSq = Infinity;
  let bestSegIdx = 0;
  let bestT = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const [lat1, lng1] = coords[i];
    const [lat2, lng2] = coords[i + 1];

    const ax = (lng1 - lng) * metersPerDegLng;
    const ay = (lat1 - lat) * metersPerDegLat;
    const bx = (lng2 - lng) * metersPerDegLng;
    const by = (lat2 - lat) * metersPerDegLat;

    const dx = bx - ax;
    const dy = by - ay;
    const segLenSq = dx * dx + dy * dy;
    const segLen = Math.sqrt(segLenSq);
    segLengths[i] = segLen;
    totalMeters += segLen;

    let t = 0;
    if (segLenSq > 1e-6) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / segLenSq));
    }

    const px = ax + t * dx;
    const py = ay + t * dy;
    const distSq = px * px + py * py;

    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestSegIdx = i;
      bestT = t;
    }
  }

  const offRouteMeters = Math.sqrt(bestDistSq);

  let remainingMeters = (1 - bestT) * segLengths[bestSegIdx];
  for (let i = bestSegIdx + 1; i < segLengths.length; i++) {
    remainingMeters += segLengths[i];
  }

  const progressFraction =
    totalMeters > 1 ? Math.max(0, Math.min(1, 1 - remainingMeters / totalMeters)) : 1;

  return {
    offRouteMeters,
    remainingKm: Math.max(0, remainingMeters / 1000),
    progressFraction,
    closestSegmentIndex: bestSegIdx,
  };
}

/** Rounds meters cleanly for human-readable navigation prompts */
export function roundNavMeters(meters: number): number {
  const m = Math.max(0, meters);
  if (m >= 1000) return Math.round(m / 100) * 100;
  if (m >= 200) return Math.round(m / 50) * 50;
  if (m >= 50) return Math.round(m / 10) * 10;
  if (m >= 15) return Math.round(m / 5) * 5;
  return Math.round(m);
}

export function formatShortNavDistance(meters: number, lang: Language): string {
  const m = Math.max(0, meters);
  if (m >= 1000) {
    const km = (m / 1000).toFixed(1);
    return lang === 'ar' ? `${km} كم` : `${km} km`;
  }
  const rounded = roundNavMeters(m);
  return lang === 'ar' ? `${rounded} م` : `${rounded} m`;
}

function formatSpokenDistance(meters: number, lang: Language): string {
  const m = Math.max(0, meters);
  if (m >= 1000) {
    const km = (m / 1000).toFixed(1);
    return lang === 'ar' ? `${km} كيلومتر` : `${km} kilometers`;
  }
  const rounded = roundNavMeters(m);
  return lang === 'ar' ? `${rounded} متر` : `${rounded} meters`;
}

export function formatTurnInstruction(
  step: Pick<NavStep, 'kind' | 'streetName' | 'exitNumber'>,
  distToTurnMeters: number,
  lang: Language,
): { instruction: string; displayKind: NavManeuverKind } {
  const distText = formatSpokenDistance(distToTurnMeters, lang);
  const immediate = distToTurnMeters <= 25;
  const street = step.streetName ? step.streetName.trim() : '';

  if (lang === 'ar') {
    const ontoStreet = street ? ` إلى ${street}` : '';
    const onStreet = street ? ` في ${street}` : '';

    if (step.kind === 'arrive') {
      if (distToTurnMeters <= 60) {
        return {
          instruction:
            distToTurnMeters <= 20
              ? 'وصلت إلى الوجهة المحددة'
              : `اقتربت من الوصول إلى الوجهة — على بُعد ${distText}`,
          displayKind: 'arrive',
        };
      }
      return {
        instruction: `استمر للأمام لمسافة ${distText} حتى الوصول للوجهة`,
        displayKind: 'straight',
      };
    }

    if (step.kind === 'roundabout') {
      const exitStr = step.exitNumber ? ` واخرج من المخرج ${step.exitNumber}` : '';
      return {
        instruction: immediate
          ? `ادخل الدوار الآن${exitStr}${ontoStreet}`
          : `بعد ${distText} ادخل الدوار${exitStr}${ontoStreet}`,
        displayKind: 'roundabout',
      };
    }

    if (step.kind === 'uturn') {
      return {
        instruction: immediate
          ? `قم بالدوران للخلف الآن${ontoStreet}`
          : `بعد ${distText} قم بالدوران للخلف${ontoStreet}`,
        displayKind: 'uturn',
      };
    }

    if (step.kind === 'right') {
      return {
        instruction: immediate
          ? `اتجه يميناً الآن${ontoStreet}`
          : `بعد ${distText} اتجه يميناً${ontoStreet}`,
        displayKind: 'right',
      };
    }

    if (step.kind === 'slight_right') {
      return {
        instruction: immediate
          ? `انحرف قليلاً لليمين${ontoStreet}`
          : `بعد ${distText} انحرف قليلاً لليمين${ontoStreet}`,
        displayKind: 'slight_right',
      };
    }

    if (step.kind === 'sharp_right') {
      return {
        instruction: immediate
          ? `انعطف بحدة لليمين${ontoStreet}`
          : `بعد ${distText} انعطف بحدة لليمين${ontoStreet}`,
        displayKind: 'sharp_right',
      };
    }

    if (step.kind === 'left') {
      return {
        instruction: immediate
          ? `اتجه يساراً الآن${ontoStreet}`
          : `بعد ${distText} اتجه يساراً${ontoStreet}`,
        displayKind: 'left',
      };
    }

    if (step.kind === 'slight_left') {
      return {
        instruction: immediate
          ? `انحرف قليلاً لليسار${ontoStreet}`
          : `بعد ${distText} انحرف قليلاً لليسار${ontoStreet}`,
        displayKind: 'slight_left',
      };
    }

    if (step.kind === 'sharp_left') {
      return {
        instruction: immediate
          ? `انعطف بحدة لليسار${ontoStreet}`
          : `بعد ${distText} انعطف بحدة لليسار${ontoStreet}`,
        displayKind: 'sharp_left',
      };
    }

    return {
      instruction: `استمر للأمام لمسافة ${distText}${onStreet}`,
      displayKind: 'straight',
    };
  }

  // English instructions
  const ontoStreetEn = street ? ` onto ${street}` : '';
  const onStreetEn = street ? ` on ${street}` : '';

  if (step.kind === 'arrive') {
    if (distToTurnMeters <= 60) {
      return {
        instruction:
          distToTurnMeters <= 20
            ? 'You have arrived at the destination'
            : `Arriving at destination in ${distText}`,
        displayKind: 'arrive',
      };
    }
    return {
      instruction: `Continue straight for ${distText} to destination`,
      displayKind: 'straight',
    };
  }

  if (step.kind === 'roundabout') {
    const exitStr = step.exitNumber ? ` and take exit ${step.exitNumber}` : '';
    return {
      instruction: immediate
        ? `Enter roundabout${exitStr}${ontoStreetEn}`
        : `In ${distText}, enter roundabout${exitStr}${ontoStreetEn}`,
      displayKind: 'roundabout',
    };
  }

  if (step.kind === 'uturn') {
    return {
      instruction: immediate
        ? `Make a U-turn now${ontoStreetEn}`
        : `In ${distText}, make a U-turn${ontoStreetEn}`,
      displayKind: 'uturn',
    };
  }

  if (step.kind === 'right') {
    return {
      instruction: immediate
        ? `Turn right now${ontoStreetEn}`
        : `In ${distText}, turn right${ontoStreetEn}`,
      displayKind: 'right',
    };
  }

  if (step.kind === 'slight_right') {
    return {
      instruction: immediate
        ? `Keep slight right${ontoStreetEn}`
        : `In ${distText}, bear slight right${ontoStreetEn}`,
      displayKind: 'slight_right',
    };
  }

  if (step.kind === 'sharp_right') {
    return {
      instruction: immediate
        ? `Take sharp right${ontoStreetEn}`
        : `In ${distText}, take a sharp right${ontoStreetEn}`,
      displayKind: 'sharp_right',
    };
  }

  if (step.kind === 'left') {
    return {
      instruction: immediate
        ? `Turn left now${ontoStreetEn}`
        : `In ${distText}, turn left${ontoStreetEn}`,
      displayKind: 'left',
    };
  }

  if (step.kind === 'slight_left') {
    return {
      instruction: immediate
        ? `Keep slight left${ontoStreetEn}`
        : `In ${distText}, bear slight left${ontoStreetEn}`,
      displayKind: 'slight_left',
    };
  }

  if (step.kind === 'sharp_left') {
    return {
      instruction: immediate
        ? `Take sharp left${ontoStreetEn}`
        : `In ${distText}, take a sharp left${ontoStreetEn}`,
      displayKind: 'sharp_left',
    };
  }

  return {
    instruction: `Continue straight for ${distText}${onStreetEn}`,
    displayKind: 'straight',
  };
}

/**
 * Selects the upcoming OSRM maneuver step based on the courier's remaining
 * route distance along the polyline and builds the live turn-by-turn state.
 */
export function resolveActiveTurn(
  steps: NavStep[],
  remainingRouteMeters: number,
  lang: Language,
): ActiveTurnState {
  const safeRemaining = Math.max(0, remainingRouteMeters);

  // Fallback when OSRM steps aren't available (e.g. direct-line fallback)
  if (!steps || steps.length === 0) {
    const fallbackKind: NavManeuverKind = safeRemaining <= 60 ? 'arrive' : 'straight';
    const { instruction, displayKind } = formatTurnInstruction(
      { kind: fallbackKind, streetName: '' },
      safeRemaining,
      lang,
    );
    return {
      stepIndex: 0,
      kind: displayKind,
      distToTurnMeters: safeRemaining,
      streetName: '',
      instruction,
      shortDistanceLabel: formatShortNavDistance(safeRemaining, lang),
      announcementKey: `fallback-${displayKind}`,
    };
  }

  let activeStep = steps[steps.length - 1];
  for (let i = 1; i < steps.length; i++) {
    const candidate = steps[i];
    if (candidate.remainingFromHereToEndMeters < safeRemaining - 15) {
      activeStep = candidate;
      break;
    }
  }

  const distToTurnMeters = Math.max(
    0,
    safeRemaining - activeStep.remainingFromHereToEndMeters,
  );

  const { instruction, displayKind } = formatTurnInstruction(
    activeStep,
    distToTurnMeters,
    lang,
  );

  const proximityBand =
    distToTurnMeters <= 40 ? 'now' : distToTurnMeters <= 140 ? 'near' : 'ahead';

  return {
    stepIndex: activeStep.index,
    kind: displayKind,
    distToTurnMeters,
    streetName: activeStep.streetName,
    instruction,
    shortDistanceLabel: formatShortNavDistance(distToTurnMeters, lang),
    announcementKey: `step-${activeStep.index}-${proximityBand}`,
  };
}

/**
 * Safely speaks a turn-by-turn instruction using the Web Speech API.
 * Gracefully no-ops if speechSynthesis or Arabic voices are unavailable.
 */
export function speakNavInstruction(text: string, lang: Language): void {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (!text || !text.trim()) return;

    const synth = window.speechSynthesis;
    synth.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang === 'ar' ? 'ar-EG' : 'en-US';
    utterance.rate = lang === 'ar' ? 1.02 : 1.0;
    utterance.pitch = 1.0;

    const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
    if (voices && voices.length > 0) {
      const preferred =
        lang === 'ar'
          ? voices.find((v) => v.lang.toLowerCase().startsWith('ar-eg')) ||
            voices.find((v) => v.lang.toLowerCase().startsWith('ar-sa')) ||
            voices.find((v) => v.lang.toLowerCase().startsWith('ar'))
          : voices.find((v) => v.lang.toLowerCase().startsWith('en-us')) ||
            voices.find((v) => v.lang.toLowerCase().startsWith('en'));

      if (preferred) {
        utterance.voice = preferred;
        utterance.lang = preferred.lang;
      }
    }

    synth.speak(utterance);
  } catch {
    // Ignore speech synthesis errors on unsupported mobile WebViews
  }
}

export function stopNavSpeech(): void {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}
