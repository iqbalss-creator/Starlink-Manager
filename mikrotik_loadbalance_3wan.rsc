# ==============================================================================
# SCRIPT LOAD BALANCE 3 WAN (PCC + FAILOVER DENGAN ETHER4 PRIORITY 1)
# Kompatibel untuk MikroTik RouterOS v7 (RB1100AHx4 / CCR / x86)
# ==============================================================================
# Interface WAN:
# - WAN 1: "INTERNET - ether1" (Starlink 1 - Gateway: 192.168.1.1)
# - WAN 2: "INTERNET - ether3" (Starlink 2 - Gateway: 10.0.0.1)
# - WAN 3: "INTERNET - ether4" (ISP Baru    - Priority 1)
# ==============================================================================

# 1. Pastikan DHCP Client aktif pada ether4 (tanpa default route otomatis)
/ip dhcp-client
add interface="INTERNET - ether4" add-default-route=no use-peer-dns=yes use-peer-ntp=yes disabled=no

# 2. Tambahkan Routing Table untuk RouterOS v7 (to_WAN3)
/routing table
add name=to_WAN3 fib disabled=no

# 3. NAT Masquerade untuk semua interface WAN
/ip firewall nat
add chain=srcnat out-interface="INTERNET - ether4" action=masquerade comment="NAT-WAN3-ether4"
add chain=srcnat out-interface="INTERNET - ether1" action=masquerade comment="NAT-WAN1-ether1"
add chain=srcnat out-interface="INTERNET - ether3" action=masquerade comment="NAT-WAN2-ether3"

# 4. Buat Address List untuk Local IP (Bypass Local Traffic)
/ip firewall address-list
add list=LOCAL-IP address=10.0.0.0/8 comment="Local Private IP"
add list=LOCAL-IP address=172.16.0.0/12 comment="Local Private IP"
add list=LOCAL-IP address=192.168.0.0/16 comment="Local Private IP"

# 5. Mangle Rules: Load Balancing PCC 3 WAN
/ip firewall mangle
# Accept / Bypass traffic lokal agar tidak terkena load balancing
add chain=prerouting dst-address-list=LOCAL-IP src-address-list=LOCAL-IP action=accept comment="Bypass Local Subnets"

# Input Connection Mark (agar request yang masuk ke IP WAN dibalas lewat WAN yang sama)
add chain=input in-interface="INTERNET - ether4" connection-state=new action=mark-connection new-connection-mark=WAN3_conn passthrough=yes comment="WAN3 Input Mark"
add chain=input in-interface="INTERNET - ether1" connection-state=new action=mark-connection new-connection-mark=WAN1_conn passthrough=yes comment="WAN1 Input Mark"
add chain=input in-interface="INTERNET - ether3" connection-state=new action=mark-connection new-connection-mark=WAN2_conn passthrough=yes comment="WAN2 Input Mark"

# Output Routing Mark (untuk respon traffic lokal router)
add chain=output connection-mark=WAN3_conn action=mark-routing new-routing-mark=to_WAN3 passthrough=no
add chain=output connection-mark=WAN1_conn action=mark-routing new-routing-mark=to_WAN1 passthrough=no
add chain=output connection-mark=WAN2_conn action=mark-routing new-routing-mark=to_WAN2 passthrough=no

# PCC Classifier (Membagi koneksi client LAN / Hotspot ke 3 ISP)
# Rasio 3 WAN: 3/0 ke WAN3 (Priority 1), 3/1 ke WAN1, 3/2 ke WAN2
add chain=prerouting in-interface=bridge-HOTSPOT-PTP dst-address-list=!LOCAL-IP connection-state=new per-connection-classifier=both-addresses-and-ports:3/0 action=mark-connection new-connection-mark=WAN3_conn passthrough=yes comment="PCC 3/0 -> WAN3"
add chain=prerouting in-interface=bridge-HOTSPOT-PTP dst-address-list=!LOCAL-IP connection-state=new per-connection-classifier=both-addresses-and-ports:3/1 action=mark-connection new-connection-mark=WAN1_conn passthrough=yes comment="PCC 3/1 -> WAN1"
add chain=prerouting in-interface=bridge-HOTSPOT-PTP dst-address-list=!LOCAL-IP connection-state=new per-connection-classifier=both-addresses-and-ports:3/2 action=mark-connection new-connection-mark=WAN2_conn passthrough=yes comment="PCC 3/2 -> WAN2"

# Mangle Mark Routing dari connection mark
add chain=prerouting in-interface=bridge-HOTSPOT-PTP connection-mark=WAN3_conn action=mark-routing new-routing-mark=to_WAN3 passthrough=no
add chain=prerouting in-interface=bridge-HOTSPOT-PTP connection-mark=WAN1_conn action=mark-routing new-routing-mark=to_WAN1 passthrough=no
add chain=prerouting in-interface=bridge-HOTSPOT-PTP connection-mark=WAN2_conn action=mark-routing new-routing-mark=to_WAN2 passthrough=no

# 6. Static Routing & Failover (Priority 1 = ether4)
# Catatan: Ganti gateway-wan3 jika IP modem ether4 berbeda dari gateway dynamic dhcp
/ip route
# Jalur khusus tabel routing per-ISP
add dst-address=0.0.0.0/0 gateway="INTERNET - ether4" routing-table=to_WAN3 check-gateway=ping comment="Route-to-WAN3"
add dst-address=0.0.0.0/0 gateway="INTERNET - ether1" routing-table=to_WAN1 check-gateway=ping comment="Route-to-WAN1"
add dst-address=0.0.0.0/0 gateway="INTERNET - ether3" routing-table=to_WAN2 check-gateway=ping comment="Route-to-WAN2"

# Jalur Utama Tabel MAIN dengan Distance (Priority 1 = ether4):
# Distance 1: ether4 (ISP Utama / Priority 1)
# Distance 2: ether1 (Backup 1)
# Distance 3: ether3 (Backup 2)
add dst-address=0.0.0.0/0 gateway="INTERNET - ether4" distance=1 check-gateway=ping comment="LB3-Main-Priority1-WAN3"
add dst-address=0.0.0.0/0 gateway="INTERNET - ether1" distance=2 check-gateway=ping comment="LB3-Main-Priority2-WAN1"
add dst-address=0.0.0.0/0 gateway="INTERNET - ether3" distance=3 check-gateway=ping comment="LB3-Main-Priority3-WAN2"
