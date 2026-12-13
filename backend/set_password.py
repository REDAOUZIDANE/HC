"""Change the EquiLigne login (identifiant + mot de passe).

    .venv\\Scripts\\python.exe set_password.py [IDENTIFIANT]

Writes instance/auth.json (password stored as a hash). Restart the server to apply it:
sessions opened with the previous credentials are then closed.
"""
from __future__ import annotations

import getpass
import json
import os
import sys

from werkzeug.security import generate_password_hash

from config import Config


def main() -> int:
    user = (sys.argv[1] if len(sys.argv) > 1 else input("Identifiant : ")).strip()
    if not user:
        print("Identifiant vide : rien n'a été modifié.")
        return 1
    pw = getpass.getpass("Nouveau mot de passe : ")
    if len(pw) < 6:
        print("Mot de passe trop court (6 caractères minimum) : rien n'a été modifié.")
        return 1
    if getpass.getpass("Confirmez le mot de passe : ") != pw:
        print("Les deux saisies sont différentes : rien n'a été modifié.")
        return 1
    os.makedirs(os.path.dirname(Config.AUTH_FILE), exist_ok=True)
    with open(Config.AUTH_FILE, "w", encoding="utf-8") as fh:
        json.dump({"username": user, "password_hash": generate_password_hash(pw)}, fh)
    print(f"Identifiants enregistrés pour {user.upper()}. Redémarrez le serveur pour les appliquer.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
