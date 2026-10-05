#!/usr/bin/env python3
"""
Arma publicar/ con lo que la app necesita (Netlify lo corre en cada push).

    python publicar.py

- Deja afuera lo de desarrollo y marca/ (originales de la marca).
- Verifica que exista cada archivo del PRECACHE de sw.js: uno que falte hace
  fallar la instalación del service worker y la app queda sin modo offline.
- Le pone a sw.js una CACHE_VERSION con el hash del contenido: cada cambio
  es una versión nueva, sin tener que acordarse de subirla.
"""

import hashlib
import re
import shutil
import sys
from pathlib import Path

RAIZ = Path(__file__).parent
DESTINO = RAIZ / 'publicar'

# panel/ se publica pero no está en el PRECACHE: no es la app.
ARCHIVOS = ['index.html', 'manifest.webmanifest', 'sw.js', '_headers']
CARPETAS = ['css', 'js', 'img', 'icons', 'fonts', 'panel']

# Dentro de las carpetas, lo que no corresponde publicar.
EXCLUIR = {'README.md', '.gitkeep'}


def leer_precache():
    """Saca la lista de archivos del PRECACHE de sw.js."""
    sw = (RAIZ / 'sw.js').read_text(encoding='utf-8')
    bloque = re.search(r'const PRECACHE = \[(.*?)\];', sw, re.S)
    if not bloque:
        return []
    return re.findall(r"'([^']+)'", bloque.group(1))


def verificar_precache():
    """Confirma que exista cada archivo del precache. Devuelve los que faltan."""
    faltan = []
    for ruta in leer_precache():
        if ruta == '.':          # la raíz: la sirve index.html
            continue
        if not (RAIZ / ruta).exists():
            faltan.append(ruta)
    return faltan


def css_completo():
    """Todo el CSS junto, para saber qué recursos se usan de verdad."""
    return '\n'.join(f.read_text(encoding='utf-8') for f in (RAIZ / 'css').glob('*.css'))


def copiar():
    if DESTINO.exists():
        shutil.rmtree(DESTINO)
    DESTINO.mkdir()

    css = css_completo()
    omitidas = []

    copiados = 0
    for nombre in ARCHIVOS:
        origen = RAIZ / nombre
        if origen.exists():
            shutil.copy2(origen, DESTINO / nombre)
            copiados += 1

    for carpeta in CARPETAS:
        origen = RAIZ / carpeta
        if not origen.is_dir():
            continue
        for archivo in origen.iterdir():
            if not archivo.is_file() or archivo.name in EXCLUIR:
                continue

            # Las fuentes solo viajan si alguna regla @font-face las nombra.
            # Una fuente que está en la carpeta pero que el CSS todavía no usa
            # es peso muerto en el paquete (y una .ttf pesa ~100 KB).
            if carpeta == 'fonts' and archivo.name not in css:
                omitidas.append(f'{carpeta}/{archivo.name}')
                continue

            (DESTINO / carpeta).mkdir(exist_ok=True)
            shutil.copy2(archivo, DESTINO / carpeta / archivo.name)
            copiados += 1

    return copiados, omitidas


def versionar():
    """Reemplaza CACHE_VERSION en publicar/sw.js por un hash del contenido."""
    sw = (RAIZ / 'sw.js').read_text(encoding='utf-8')
    h = hashlib.sha256(sw.encode('utf-8'))
    for ruta in leer_precache():
        if ruta != '.':
            h.update((RAIZ / ruta).read_bytes())
    version = 'caja-doblecara-' + h.hexdigest()[:10]
    sw = re.sub(r"const CACHE_VERSION = '[^']*'", f"const CACHE_VERSION = '{version}'", sw)
    (DESTINO / 'sw.js').write_text(sw, encoding='utf-8')
    return version


def peso(carpeta):
    return sum(f.stat().st_size for f in carpeta.rglob('*') if f.is_file())


def main():
    faltan = verificar_precache()
    if faltan:
        print('ERROR: sw.js precachea archivos que no existen:\n')
        for ruta in faltan:
            print(f'  - {ruta}')
        print('\nSi se publica así, el service worker no va a poder instalarse')
        print('y la app se queda SIN modo offline. Corrige PRECACHE en sw.js')
        print('o agrega los archivos que faltan.')
        return 1

    copiados, omitidas = copiar()
    version = versionar()

    print(f'Listo: {copiados} archivos en publicar/  ({peso(DESTINO) / 1024:.0f} KB)')
    print(f'Version del cache: {version}')

    if omitidas:
        print('\nOmitidas por no estar usadas en el CSS:')
        for ruta in omitidas:
            print(f'  - {ruta}')

    return 0


if __name__ == '__main__':
    sys.exit(main())
