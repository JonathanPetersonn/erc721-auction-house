# ERC721 Auction House

Sealed-bid (commit-reveal) auction house for ERC721 NFTs. Bidders commit a blinded hash during the bidding phase, then reveal their bid and send ETH during the reveal phase. Highest bid wins; ties go to the first valid reveal.

## How it works

1. Seller approves the AuctionHouse contract and calls `createAuction()` — the NFT is transferred to the contract
2. **Bidding phase**: bidders submit `commitBid(auctionId, hash)` where hash = `keccak256(abi.encodePacked(amount, secret))`
3. **Reveal phase**: bidders call `revealBid(auctionId, amount, secret)` and send ETH equal to their bid amount
4. **Finalize**: anyone calls `finalize(auctionId)` — NFT goes to the highest bidder (or back to seller if no bids). Seller receives ETH minus a 2.5% fee
5. **Withdraw**: losing bidders reclaim their ETH via `withdraw(auctionId)`

## Setup

```bash
npm install
```

## Compile

```bash
npx hardhat compile
```

## Test

```bash
npx hardhat test
```

With gas reporting:

```bash
REPORT_GAS=true npx hardhat test
```

## Deploy (Rinkeby)

Copy `.env.example` to `.env` and fill in your values, then:

```bash
npx hardhat run scripts/deploy.js --network rinkeby
```

## TODO

- [ ] Add emergency withdrawal for stuck NFTs
- [ ] Add minimum bid amount
- [ ] Support ERC20 token bids
- [ ] Frontend
- [ ] Mainnet deploy
