# MikroTik Hotspot Walled Garden for Allstar Portal + DOKU + QRIS + E-Wallet + Bank
# Paste commands below into MikroTik Terminal (New Terminal)

/ip hotspot walled-garden
# Portal & DOKU
add dst-host=allstar.my.id action=allow comment="Portal Allstar"
add dst-host=*.allstar.my.id action=allow comment="Subdomain Allstar"
add dst-host=*.doku.com action=allow comment="DOKU Payment Gateway"
add dst-host=doku.com action=allow comment="DOKU Root Domain"

# QRIS
add dst-host=*.qris.id action=allow comment="QRIS"
add dst-host=qris.id action=allow comment="QRIS Root"

# E-Wallet (DANA, OVO, GoPay, ShopeePay, LinkAja)
add dst-host=*.dana.id action=allow comment="E-Wallet DANA"
add dst-host=*.ovo.id action=allow comment="E-Wallet OVO"
add dst-host=*.gopay.co.id action=allow comment="E-Wallet GoPay"
add dst-host=*.gojekapi.com action=allow comment="E-Wallet GoPay API"
add dst-host=*.shopeepay.co.id action=allow comment="E-Wallet ShopeePay"
add dst-host=*.shopee.co.id action=allow comment="E-Wallet Shopee"
add dst-host=*.linkaja.id action=allow comment="E-Wallet LinkAja"

# Bank / Mobile Banking / VA
add dst-host=*.bca.co.id action=allow comment="Bank BCA"
add dst-host=*.klikbca.com action=allow comment="Bank KlikBCA"
add dst-host=*.bri.co.id action=allow comment="Bank BRI"
add dst-host=*.bni.co.id action=allow comment="Bank BNI"
add dst-host=*.bankmandiri.co.id action=allow comment="Bank Mandiri"
add dst-host=*.bankbsi.co.id action=allow comment="Bank BSI"
add dst-host=*.cimbniaga.co.id action=allow comment="Bank CIMB Niaga"
add dst-host=*.permatabank.com action=allow comment="Bank Permata"
