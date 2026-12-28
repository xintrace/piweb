import assert from "node:assert/strict";
import test from "node:test";
import { parseDarwinNetstat, parseProcNetDev } from "../server/net-speed.mjs";

test("parseDarwinNetstat 汇总物理网卡收发字节并排除回环与隧道", () => {
  const sample = [
    "Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll",
    "lo0        16384 <Link#1>                       3295540     0 9903242126  3295540     0 9903242126     0",
    "en0        1500  <Link#14>   fa:9a:14:d8:69:59  5795963     0 3901938849  2535634     0 2134521351     0",
    "utun0      1500  <Link#19>                            0     0          0        1     0        100     0",
    "en1        1500  <Link#10>   36:56:c0:b6:aa:80      100     0       1024       50     0        512     0",
  ].join("\n");
  assert.deepEqual(parseDarwinNetstat(sample), { rx: 3901938849 + 1024, tx: 2134521351 + 512 });
});

test("parseProcNetDev 汇总物理网卡收发字节并排除 lo", () => {
  const sample = [
    "Inter-|   Receive                                                |  Transmit",
    " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed",
    "    lo: 999999 10 0 0 0 0 0 0 888888 10 0 0 0 0 0 0",
    "  eth0: 12345 100 0 0 0 0 0 0 6789 80 0 0 0 0 0 0",
    " wlp2s0: 500 5 0 0 0 0 0 0 700 6 0 0 0 0 0 0",
  ].join("\n");
  assert.deepEqual(parseProcNetDev(sample), { rx: 12845, tx: 7489 });
});
