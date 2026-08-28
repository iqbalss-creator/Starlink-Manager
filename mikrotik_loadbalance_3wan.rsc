# ==============================================================================
# SCRIPT LOAD BALANCE 3 WAN (WEIGHTED PCC 2:1:1 + FAILOVER)
# ETHER4 PALING UTAMA (50% TRAFFIC), ETHER1 (25%), ETHER3 (25%) - SEMUA AKTIF
# Kompatibel untuk MikroTik RouterOS v7 (RB1100AHx4 / CCR / x86)
# ==============================================================================
# Interface WAN:
# - WAN 3: "INTERNET - ether4" (ISP Baru    - Paling Utama / 50% / Distance 1)
# - WAN 1: "INTERNET - ether1" (Starlink 1 - 25% Traffic / Distance 2)
# - WAN 2: "INTERNET - ether3" (Starlink 2 - 25% Traffic / Distance 3)
# ==============================================================================

# 1. DHCP Client pada ether4 (tanpa default-route otomatis)
/ip dhcp-client
add interface="INTERNET - ether4" add-default-route=no use-peer-dns=yes use-peer-ntp=yes disabled=no comment="DHCP-WAN3-ether4"

# 2. Routing Table untuk RouterOS v7
/routing table
add name=to_WAN3 fib disabled=no
add name=to_WAN1 fib disabled=no
add name=to_WAN2 fib disabled=no

# 3. NAT Masquerade untuk semua interface WAN
/ip firewall nat
add chain=srcnat out-interface="INTERNET - ether4" action=masquerade comment="NAT-WAN3-ether4"
add chain=srcnat out-interface="INTERNET - ether1" action=masquerade comment="NAT-WAN1-ether1"
add chain=srcnat out-interface="INTERNET - ether3" action=masquerade comment="NAT-WAN2-ether3"

# 4. Address List untuk Local IP (Bypass Local Traffic)
/ip firewall address-list
add list=LOCAL-IP address=10.0.0.0/8 comment="Local Private IP"
add list=LOCAL-IP address=172.16.0.0/12 comment="Local Private IP"
add list=LOCAL-IP address=192.168.0.0/16 comment="Local Private IP"

# 5. Mangle Rules: Weighted PCC (Ratio 2:1:1 -> 50% ether4, 25% ether1, 25% ether3)
/ip firewall mangle
# Bypass traffic lokal
add chain=prerouting dst-address-list=LOCAL-IP src-address-list=LOCAL-IP action=accept comment="Bypass Local Subnets"

# Input Connection Mark
add chain=input in-interface="INTERNET - ether4" connection-state=new action=mark-connection new-connection-mark=WAN3_conn passthrough=yes comment="WAN3 Input Mark"
add chain=input in-interface="INTERNET - ether1" connection-state=new action=mark-connection new-connection-mark=WAN1_conn passthrough=yes comment="WAN1 Input Mark"
add chain=input in-interface="INTERNET - ether3" connection-state=new action=mark-connection new-connection-mark=WAN2_conn passthrough=yes comment="WAN2 Input Mark"

# Output Routing Mark
add chain=output connection-mark=WAN3_conn action=mark-routing new-routing-mark=to_WAN3 passthrough=no
add chain=output connection-mark=WAN1_conn action=mark-routing new-routing-mark=to_WAN1 passthrough=no
add chain=output connection-mark=WAN2_conn action=mark-routing new-routing-mark=to_WAN2 passthrough=no

# Weighted PCC Classifier (Membagi koneksi: 50% ke ether4 Utama, 25% ke ether1, 25% ke ether3)
add chain=prerouting in-interface=bridge-HOTSPOT-PTP dst-address-list=!LOCAL-IP connection-state=new per-connection-classifier=both-addresses-and-ports:4/0 action=mark-connection new-connection-mark=WAN3_conn passthrough=yes comment="PCC 4/0 -> WAN3 (ether4 Utama)"
add chain=prerouting in-interface=bridge-HOTSPOT-PTP dst-address-list=!LOCAL-IP connection-state=new per-connection-classifier=both-addresses-and-ports:4/1 action=mark-connection new-connection-mark=WAN3_conn passthrough=yes comment="PCC 4/1 -> WAN3 (ether4 Utama)"
add chain=prerouting in-interface=bridge-HOTSPOT-PTP dst-address-list=!LOCAL-IP connection-state=new per-connection-classifier=both-addresses-and-ports:4/2 action=mark-connection new-connection-mark=WAN1_conn passthrough=yes comment="PCC 4/2 -> WAN1 (Starlink 1)"
add chain=prerouting in-interface=bridge-HOTSPOT-PTP dst-address-list=!LOCAL-IP connection-state=new per-connection-classifier=both-addresses-and-ports:4/3 action=mark-connection new-connection-mark=WAN2_conn passthrough=yes comment="PCC 4/3 -> WAN2 (Starlink 2)"

# Mangle Routing Mark
add chain=prerouting in-interface=bridge-HOTSPOT-PTP connection-mark=WAN3_conn action=mark-routing new-routing-mark=to_WAN3 passthrough=no
add chain=prerouting in-interface=bridge-HOTSPOT-PTP connection-mark=WAN1_conn action=mark-routing new-routing-mark=to_WAN1 passthrough=no
add chain=prerouting in-interface=bridge-HOTSPOT-PTP connection-mark=WAN2_conn action=mark-routing new-routing-mark=to_WAN2 passthrough=no

# 6. Routing Table & Failover (Priority 1 = ether4)
/ip route
# Jalur dedicated per Routing Table
add dst-address=0.0.0.0/0 gateway=192.168.2.1 routing-table=to_WAN3 check-gateway=ping comment="LB3-Route-WAN3"
add dst-address=0.0.0.0/0 gateway=192.168.1.1 routing-table=to_WAN1 check-gateway=ping comment="LB3-Route-WAN1"
add dst-address=0.0.0.0/0 gateway=10.0.0.1  routing-table=to_WAN2 check-gateway=ping comment="LB3-Route-WAN2"

# Jalur Utama Tabel MAIN dengan Distance (Default Gateway Utama = ether4):
add dst-address=0.0.0.0/0 gateway=192.168.2.1 distance=1 check-gateway=ping comment="LB3-Main-Priority1-WAN3(ether4)"
add dst-address=0.0.0.0/0 gateway=192.168.1.1 distance=2 check-gateway=ping comment="LB3-Main-Priority2-WAN1(ether1)"
add dst-address=0.0.0.0/0 gateway=10.0.0.1  distance=3 check-gateway=ping comment="LB3-Main-Priority3-WAN2(ether3)"
