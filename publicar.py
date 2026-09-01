#!/usr/bin/env python3
"""
Arma la carpeta publicar/ con exactamente lo que la app necesita para correr.

    python publicar.py

Por qué existe: al publicar se sube TODO lo que haya en la carpeta. Este
script deja afuera lo que es solo de desarrollo (CLAUDE.md, .claude/) y, sobre
todo, marca/ — los originales de la marca del colectivo, que la app no usa y
que no tienen por qué quedar accesibles en una URL pública. De paso baja el
peso de ~2 MB a ~400 KB.

Antes de copiar verifica que todos los archivos listados en PRECACHE de sw.js
existan de verdad. Esa comprobación evita el peor error posible de esta app:
si un archivo del precache devuelve 404, el cache.addAll del service worker
falla ENTERO, la instalación se cae, y la app se queda sin modo offline.

No es un "build": no compila ni transforma nada. Solo copia.
"""

import re
import shutil
import sys
from pathlib import Path

RAIZ = Path(__file__).parent
DESTINO = RAIZ / 'publicar'

# Lo que sí va. Archivos sueltos y carpetas completas.
#
# panel/ es el panel del operador: una página aparte del mismo sitio,
# que NO es la app (ver panel/panel.js). Por eso está acá y no en el
# PRECACHE de sw.js — se publica junto a todo lo demás, pero el service
# worker la deja pasar sin tocarla.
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

    version = re.search(r"CACHE_VERSION = '([^']+)'", (RAIZ / 'sw.js').read_text(encoding='utf-8'))
    copiados, omitidas = copiar()

    print(f'Listo: {copiados} archivos en publicar/  ({peso(DESTINO) / 1024:.0f} KB)')
    if version:
        print(f'Version del cache: {version.group(1)}')

    if omitidas:
        print('\nOmitidas por no estar usadas en el CSS:')
        for ruta in omitidas:
            print(f'  - {ruta}')

    print('\nArrastra la carpeta publicar/ a https://app.netlify.com/drop')
    return 0


if __name__ == '__main__':
    sys.exit(main())
