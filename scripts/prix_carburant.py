"""Prix du carburant par région → carburant-prix.json (lu par l'appli, v2.82).

Sources publiques et gratuites (moyennes hebdomadaires, taxes incluses) :
- États-Unis : U.S. Energy Information Administration (EIA), domaine public.
  Diesel par région PADD (+ Californie) ; essence ordinaire par région et quelques États.
- Canada : Ressources naturelles Canada (RNCan), prix moyens par ville → moyenne par province.

Lancé chaque semaine par .github/workflows/prix-carburant.yml (ou à la main :
  pip install pandas xlrd lxml ; python scripts/prix_carburant.py).
"""
import io, json, datetime, sys, urllib.request
import pandas as pd

UA = {'User-Agent': 'Mozilla/5.0 (CapRoute RV prix carburant)'}

def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
        return r.read()

# ---------- États-Unis (EIA) ----------
PADD = {
    'NE': 'CT ME MA NH RI VT', 'CA': 'DE DC MD NJ NY PA', 'LA': 'FL GA NC SC VA WV',
    'MW': 'IL IN IA KS KY MI MN MO NE ND SD OH OK TN WI', 'GC': 'AL AR LA MS NM TX',
    'RM': 'CO ID MT UT WY', 'WC': 'AK AZ HI NV OR WA',   # Côte Ouest sans la Californie
}
STATE_PADD = {st: p for p, sts in PADD.items() for st in sts.split()}
STATE_NAMES = {'California': 'CA', 'Colorado': 'CO', 'Florida': 'FL', 'Massachusetts': 'MA', 'Minnesota': 'MN',
               'New York': 'NY', 'Ohio': 'OH', 'Texas': 'TX', 'Washington': 'WA'}

def eia_last(xls, sheet):
    d = pd.read_excel(io.BytesIO(xls), sheet_name=sheet, header=2, engine='xlrd')
    out, date = {}, None
    for c in d.columns[1:]:
        v = d[c].dropna()
        if len(v):
            out[c] = float(v.iloc[-1])
            date = max(date or d.iloc[v.index[-1], 0], d.iloc[v.index[-1], 0])
    return out, date

def region_val(vals, *keys):
    for name, v in vals.items():
        if all(k in name for k in keys):
            return v
    return None

def us_prices():
    dsl, d1 = eia_last(get('https://www.eia.gov/petroleum/gasdiesel/xls/psw18vwall.xls'), 'Data 1')
    gx = get('https://www.eia.gov/petroleum/gasdiesel/xls/pswrgvwall.xls')
    gas, d2 = eia_last(gx, 'Data 3')      # ordinaire, toutes formulations
    conv, _ = eia_last(gx, 'Data 1')      # ordinaire conventionnelle (Côte Ouest sans la Californie)
    dp = {
        'NE': region_val(dsl, 'New England'), 'CA': region_val(dsl, 'Central Atlantic'),
        'LA': region_val(dsl, 'Lower Atlantic'), 'MW': region_val(dsl, 'Midwest'),
        'GC': region_val(dsl, 'Gulf Coast'), 'RM': region_val(dsl, 'Rocky Mountain'),
        'WC': region_val(dsl, 'Except California'),
    }
    gp = {
        'NE': region_val(gas, 'New England'), 'CA': region_val(gas, 'Central Atlantic'),
        'LA': region_val(gas, 'Lower Atlantic'), 'MW': region_val(gas, 'Midwest'),
        'GC': region_val(gas, 'Gulf Coast'), 'RM': region_val(gas, 'Rocky Mountain'),
        'WC': region_val(conv, 'West Coast'),
    }
    diesel = {st: dp[p] for st, p in STATE_PADD.items()}
    diesel['CA'] = region_val(dsl, 'California')
    essence = {st: gp[p] for st, p in STATE_PADD.items()}
    for name, st in STATE_NAMES.items():
        v = region_val(gas, f'Weekly {name} Regular')
        if v: essence[st] = v
    essence.setdefault('CA', region_val(gas, 'California'))
    return {
        'date': str(max(d1, d2))[:10],
        'diesel': {k: round(v, 3) for k, v in sorted(diesel.items()) if v},
        'essence': {k: round(v, 3) for k, v in sorted(essence.items()) if v},
        'dieselMoy': region_val(dsl, 'U.S.'), 'essenceMoy': region_val(gas, 'U.S.'),
    }

# ---------- Canada (RNCan) ----------
PROV = {
    'QC': ['Chicoutimi', 'Gasp', 'Montreal', 'Quebec', 'Sherbrooke', 'Trois', 'Gatineau', 'Rimouski', "Val d'Or", 'Drummondville'],
    'ON': ['Hamilton', 'London', 'North Bay', 'Ottawa', 'Sarnia', 'Sault Ste Marie', 'St. Catharines', 'Sudbury', 'Thunder Bay',
           'Timmins', 'Toronto', 'Windsor', 'Kingston', 'Kitchener', 'Barrie', 'Brantford', 'Guelph', 'Oshawa', 'Peterborough', 'Woodstock'],
    'MB': ['Brandon', 'Winnipeg'], 'SK': ['Prince Albert', 'Regina', 'Saskatoon', 'Moose Jaw'],
    'AB': ['Calgary', 'Edmonton', 'Lethbridge', 'Red Deer', 'Grande Prairie', 'Lloydminster'],
    'BC': ['Kamloops', 'Kelowna', 'Prince George', 'Vancouver', 'Victoria', 'Abbotsford', 'Fort St. John'],
    'NB': ['Bathurst', 'Edmundston', 'Fredericton', 'Miramichi', 'Moncton', 'Saint John', 'Campbellton', 'Grand Falls', 'Sussex'],
    'NS': ['Halifax', 'Sydney', 'Truro', 'Yarmouth', 'Kentville', 'New Glasgow'], 'PE': ['Charlottetown'],
    'NL': ['Corner Brook', 'Gander', "St. John's", 'Labrador City'], 'YT': ['Whitehorse'], 'NT': ['Yellowknife'],
}
LOC = '66,8,39,17,38,3,2,59,58,1,57,35,13,64,9,5,63,4,6,11,61,12,7,14,16,62,19,21,20,22,23,24,25,26,27,28,29,30,32,33,34,36,37,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,60,65,10,15,18,31'

def nrcan(product, year):
    url = (f'https://www2.nrcan.gc.ca/eneene/sources/pripri/prices_bycity_e.cfm?productID={product}'
           f'&locationID={LOC}&frequency=W&priceYear={year}&Redisplay=')
    d = pd.read_html(io.StringIO(get(url).decode('utf-8', 'replace')))[0]
    cities, date = {}, None
    for c in d.columns:
        if c[3] == 'Price':
            v = pd.to_numeric(d[c], errors='coerce').dropna()
            if len(v):
                cities[c[2]] = float(v.iloc[-1]) / 100   # ¢/L → $/L
                date = max(date or '', str(d.iloc[v.index[-1], 0])[:10])
    return cities, date

def ca_prices():
    out = {}
    for product, key in [(5, 'diesel'), (1, 'essence')]:
        year = datetime.date.today().year
        cities, date = nrcan(product, year)
        if not cities:
            cities, date = nrcan(product, year - 1)
        prov = {}
        for p, names in PROV.items():
            vals = [v for city, v in cities.items() if any(city.startswith(n) for n in names)]
            if vals: prov[p] = round(sum(vals) / len(vals), 3)
        out[key] = prov
        out[key + 'Moy'] = cities.get('Canada')
        out['date'] = max(out.get('date', ''), date)
    return out

if __name__ == '__main__':
    us, ca = us_prices(), ca_prices()
    data = {
        'maj': datetime.date.today().isoformat(),
        'us': {'unite': '$ US / gal', 'source': 'EIA', **us},
        'ca': {'unite': '$ CA / L', 'source': 'Ressources naturelles Canada', **ca},
    }
    if len(data['us']['diesel']) < 40 or len(data['ca']['diesel']) < 8:
        sys.exit('Données incomplètes : fichier non modifié')
    with open('carburant-prix.json', 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print('OK', data['us']['date'], data['ca']['date'])
