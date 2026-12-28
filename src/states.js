// What changes from state to state in the app's wording. A spot with no
// `state` is in NSW (schemas/spots.schema.json). Maps and lists used by the
// check scripts are in scripts/states/.
//
// `closures`: whose notices scripts/state-alerts.mjs reads, the page to send
// people to, and what is not read there (`gaps`).

const EPA_NSW = {
  link: 'EPA',
  none: 'The EPA lists no pollution source here or just upstream, which does not prove the water is clean.',
  gaps: 'Drains, sewer overflows and spills are not on these lists.',
  contaminated: 'EPA-regulated contaminated site',
  sites: 'https://www.epa.nsw.gov.au/Your-environment/Contaminated-land/notified-and-regulated-contaminated-land/list-of-notified-sites',
  licences: 'https://apps.epa.nsw.gov.au/prpoeoapp/'
};

// `filled`: the first pass over the whole state is done, so place search takes any
// town in it, however far the nearest spot is (src/geocode.js).
// `packWith`: downloaded as part of that state, not by itself; `packName` is what
// the two are called on the Offline page (Lucas, 28 Dec 2026: the ACT goes with NSW).
export const STATES = {
  NSW: { closures: { who: 'NPWS' }, name: 'NSW', packName: 'NSW and ACT', filled: true, timeZone: 'Australia/Sydney', pollution: EPA_NSW },
  ACT: { closures: { who: 'ACT Government', page: ['ACT Parks alerts', 'https://www.parks.act.gov.au/before-you-go/alerts'] }, name: 'the ACT', packWith: 'NSW', filled: true, timeZone: 'Australia/Sydney', pollution: { ...EPA_NSW, link: 'NSW EPA', none: 'NSW lists no pollution source just upstream, and the ACT has no list we could check.', gaps: 'Drains, sewer overflows and spills are not on any list.' } },
  VIC: {
    name: 'Victoria', filled: true, timeZone: 'Australia/Melbourne',
    closures: {
      who: 'Parks Victoria', page: ['Parks Victoria changed conditions', 'https://www.parks.vic.gov.au/coc-listing'],
      gaps: { text: 'Road closures and planned burns are not tracked here. Check', links: [['VicTraffic', 'https://traffic.transport.vic.gov.au/'], ['VicEmergency', 'https://emergency.vic.gov.au/respond/']] }
    },
    pollution: {
      link: 'EPA Victoria',
      unknown: 'The EPA Victoria list of polluted sites has not been checked for this walk yet, so this is unknown.',
      none: 'EPA Victoria lists no pollution source here or just upstream, which does not prove the water is clean.',
      gaps: 'Drains, sewer overflows and spills are not on that list.',
      contaminated: 'EPA-listed contaminated site',
      sites: 'https://www.epa.vic.gov.au/contaminated-land-and-groundwater',
      licences: 'https://www.epa.vic.gov.au/about-epa/public-registers/permissions'
    }
  },
  QLD: {
    name: 'Queensland', filled: true, timeZone: 'Australia/Brisbane',
    closures: { who: 'Queensland Parks', page: ['Queensland Parks alerts', 'https://parks.qld.gov.au/park-alerts'] },
    pollution: {
      link: 'Licence',
      none: 'Queensland licenses no big polluting site here or just upstream, which does not prove the water is clean.',
      gaps: 'Drains, sewer overflows and spills are not on this list, and Queensland has no public map of contaminated or PFAS sites.',
      contaminated: 'contaminated site',
      licences: 'https://apps.des.qld.gov.au/public-register/'
    }
  },
  SA: {
    name: 'South Australia', filled: true, timeZone: 'Australia/Adelaide',
    closures: {
      who: 'National Parks SA', page: ['National Parks SA closures and alerts', 'https://www.parks.sa.gov.au/know-before-you-go/closures-and-alerts'],
      gaps: { text: 'Road closures and forest reserves are not tracked here. Check', links: [['Traffic SA', 'https://www.traffic.sa.gov.au/'], ['CFS warnings', 'https://www.cfs.sa.gov.au/warnings-restrictions/']] }
    },
    pollution: {
      link: 'EPA South Australia',
      none: 'EPA South Australia licenses no polluting site here or just upstream, which does not prove the water is clean.',
      gaps: 'Drains, sewer overflows, spills and old contaminated sites are not on this list.',
      contaminated: 'EPA-listed contaminated site',
      licences: 'https://www.epa.sa.gov.au/public_register'
    }
  },
  WA: {
    name: 'Western Australia', timeZone: 'Australia/Perth',
    closures: {
      who: 'Parks and Wildlife WA', page: ['Parks and Wildlife WA park alerts', 'https://alerts.dbca.wa.gov.au/'],
      gaps: { text: 'Road closures and planned burns are not tracked here. Check', links: [['Main Roads travel map', 'https://travelmap.mainroads.wa.gov.au/'], ['Emergency WA', 'https://www.emergency.wa.gov.au/']] }
    },
    pollution: {
      link: 'National Pollutant Inventory',
      none: 'No factory, mine or treatment plant here or just upstream reports to the National Pollutant Inventory, which does not prove the water is clean.',
      gaps: 'Small sites, contaminated land, drains, sewer overflows and spills are not on this list.',
      contaminated: 'contaminated site',
      licences: 'https://www.dcceew.gov.au/environment/protection/npi'
    }
  },
  TAS: {
    name: 'Tasmania', filled: true, timeZone: 'Australia/Hobart',
    closures: {
      who: 'Parks and Wildlife Tasmania', page: ['Parks and Wildlife Tasmania alerts', 'https://parks.tas.gov.au/explore-our-parks/know-before-you-go/alerts'],
      gaps: { text: 'Road closures and planned burns are not tracked here. Check', links: [['Tasmania Police community alerts', 'https://www.police.tas.gov.au/community-alerts/'], ['TasALERT', 'https://alert.tas.gov.au/']] }
    },
    pollution: {
      link: 'National Pollutant Inventory',
      none: 'No factory, mine or treatment plant here or just upstream reports to the National Pollutant Inventory, which does not prove the water is clean.',
      gaps: 'Small sites, old mines, contaminated land, drains, sewer overflows and spills are not on this list.',
      contaminated: 'contaminated site',
      licences: 'https://www.dcceew.gov.au/environment/protection/npi'
    }
  }
};

export const stateOf = (spot) => STATES[spot?.state ?? 'NSW'] ?? STATES.NSW;

/** The BOM's warnings page for a state. NSW's covers the ACT too. */
export const warningsUrl = (state) => `https://www.bom.gov.au/${{ VIC: 'vic', QLD: 'qld', SA: 'sa', WA: 'wa', TAS: 'tas' }[state] ?? 'nsw'}/warnings/`;

/** What the clock says in a zone at a moment, as if it were UTC, in ms. */
export const offset = (timeZone, at) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
};

/** A spot's hours are on its own clock (scoring/local-clock.js). Says so where that is not Sydney's that night, else null. */
export function clockNote(spot, date) {
  const s = stateOf(spot);
  const at = new Date(`${date}T10:00:00Z`);
  const behind = (offset('Australia/Sydney', at) - offset(s.timeZone, at)) / 60000;
  if (!behind) return null;
  const hours = Math.trunc(behind / 60); // how far onLocalClock moves the forecast
  const rest = behind - hours * 60;
  if (rest) return `Clocks in ${s.name} are ${Math.abs(rest)} minutes ${rest > 0 ? 'behind' : 'ahead of'} the times shown here.`;
  return `Times here are local. Clocks in ${s.name} are ${Math.abs(hours) === 1 ? 'an hour' : `${Math.abs(hours)} hours`} ${hours > 0 ? 'behind' : 'ahead of'} Sydney.`;
}
