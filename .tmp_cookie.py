import base64, ctypes, ctypes.wintypes as wt, sqlite3, json, os
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
UD=os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\Edge\User Data")
ls=base64.b64decode(json.load(open(os.path.join(UD,"Local State"),encoding="utf-8"))["os_crypt"]["encrypted_key"])[5:]
class DATA_BLOB(ctypes.Structure):
    _fields_=[("cbData",wt.DWORD),("pbData",ctypes.POINTER(ctypes.c_char))]
buf=ctypes.create_string_buffer(ls,len(ls)); blob=DATA_BLOB(len(ls),buf); out=DATA_BLOB()
ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(blob),None,None,None,None,0,ctypes.byref(out))
key=ctypes.string_at(out.pbData,out.cbData)
path=(os.path.join(UD,"Default","Network","Cookies")).replace("\\","/")
from urllib.parse import quote
con=sqlite3.connect("file:"+quote(path)+("?immutable=1" if True else ""),uri=True)
for name,val,host,ev in con.execute("SELECT name,value,host_key,encrypted_value FROM cookies WHERE host_key LIKE '%192.168.3.193%' OR host_key LIKE '%homeassistant%'").fetchall():
    if val: print(name,"=",val)
    else:
        try: print(name,"=",AESGCM(key).decrypt(ev[3:15],ev[15:],None).decode(errors="replace"))
        except Exception as e: print(name,"=<raw>",e)
