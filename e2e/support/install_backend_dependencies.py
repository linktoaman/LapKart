import subprocess
import sys
import tomllib
from importlib.util import find_spec
from pathlib import Path


with Path('pyproject.toml').open('rb') as configuration:
    dependencies = tomllib.load(configuration)['project']['dependencies']

if find_spec('pip') is None:
    subprocess.run([sys.executable, '-m', 'ensurepip'], check=True)

subprocess.run([
    sys.executable, '-m', 'pip', '--disable-pip-version-check', 'install',
    '--quiet', '--no-compile', *dependencies,
], check=True)
