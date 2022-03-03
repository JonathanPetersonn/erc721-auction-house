const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("AuctionHouse", function () {
  let auctionHouse;
  let testNFT;
  let owner, seller, bidder1, bidder2, bidder3;

  // helpers
  const BIDDING_DURATION = 50;
  const REVEAL_DURATION = 50;

  async function mineBlocks(n) {
    for (let i = 0; i < n; i++) {
      await ethers.provider.send("evm_mine", []);
    }
  }

  function getBidHash(amount, secret) {
    return ethers.utils.solidityKeccak256(
      ["uint256", "bytes32"],
      [amount, secret]
    );
  }

  beforeEach(async function () {
    [owner, seller, bidder1, bidder2, bidder3] = await ethers.getSigners();

    const AuctionHouse = await ethers.getContractFactory("AuctionHouse");
    auctionHouse = await AuctionHouse.deploy();
    await auctionHouse.deployed();

    const TestNFT = await ethers.getContractFactory("TestNFT");
    testNFT = await TestNFT.deploy();
    await testNFT.deployed();
  });

  async function createTestAuction() {
    await testNFT.mint(seller.address);
    await testNFT
      .connect(seller)
      .approve(auctionHouse.address, 0);

    const tx = await auctionHouse
      .connect(seller)
      .createAuction(
        testNFT.address,
        0,
        BIDDING_DURATION,
        REVEAL_DURATION
      );

    return tx;
  }

  describe("createAuction", function () {
    it("should create an auction and transfer NFT", async function () {
      await createTestAuction();

      const auction = await auctionHouse.auctions(0);
      expect(auction.seller).to.equal(seller.address);
      expect(auction.nftContract).to.equal(testNFT.address);
      expect(auction.tokenId).to.equal(0);
      expect(auction.finalized).to.equal(false);

      // NFT should be held by auction house
      expect(await testNFT.ownerOf(0)).to.equal(auctionHouse.address);
    });

    it("should emit AuctionCreated event", async function () {
      await testNFT.mint(seller.address);
      await testNFT.connect(seller).approve(auctionHouse.address, 0);

      await expect(
        auctionHouse
          .connect(seller)
          .createAuction(testNFT.address, 0, BIDDING_DURATION, REVEAL_DURATION)
      ).to.emit(auctionHouse, "AuctionCreated");
    });

    it("should revert with zero bidding duration", async function () {
      await testNFT.mint(seller.address);
      await testNFT.connect(seller).approve(auctionHouse.address, 0);

      await expect(
        auctionHouse
          .connect(seller)
          .createAuction(testNFT.address, 0, 0, REVEAL_DURATION)
      ).to.be.revertedWith("Bidding duration must be > 0");
    });

    it("should revert with zero reveal duration", async function () {
      await testNFT.mint(seller.address);
      await testNFT.connect(seller).approve(auctionHouse.address, 0);

      await expect(
        auctionHouse
          .connect(seller)
          .createAuction(testNFT.address, 0, BIDDING_DURATION, 0)
      ).to.be.revertedWith("Reveal duration must be > 0");
    });
  });

  describe("commitBid", function () {
    beforeEach(async function () {
      await createTestAuction();
    });

    it("should accept a valid commit", async function () {
      const secret = ethers.utils.formatBytes32String("mysecret");
      const hash = getBidHash(ethers.utils.parseEther("1"), secret);

      await expect(auctionHouse.connect(bidder1).commitBid(0, hash))
        .to.emit(auctionHouse, "BidCommitted")
        .withArgs(0, bidder1.address);
    });

    it("should reject double commit from same address", async function () {
      const secret = ethers.utils.formatBytes32String("mysecret");
      const hash = getBidHash(ethers.utils.parseEther("1"), secret);

      await auctionHouse.connect(bidder1).commitBid(0, hash);

      await expect(
        auctionHouse.connect(bidder1).commitBid(0, hash)
      ).to.be.revertedWith("Already committed");
    });

    it("should reject commit after bidding phase", async function () {
      const secret = ethers.utils.formatBytes32String("mysecret");
      const hash = getBidHash(ethers.utils.parseEther("1"), secret);

      await mineBlocks(BIDDING_DURATION);

      await expect(
        auctionHouse.connect(bidder1).commitBid(0, hash)
      ).to.be.revertedWith("Bidding ended");
    });
  });

  describe("revealBid", function () {
    const secret1 = ethers.utils.formatBytes32String("secret1");
    const secret2 = ethers.utils.formatBytes32String("secret2");
    const bidAmount1 = ethers.utils.parseEther("2");
    const bidAmount2 = ethers.utils.parseEther("3");

    beforeEach(async function () {
      await createTestAuction();

      // commit bids
      const hash1 = getBidHash(bidAmount1, secret1);
      const hash2 = getBidHash(bidAmount2, secret2);

      await auctionHouse.connect(bidder1).commitBid(0, hash1);
      await auctionHouse.connect(bidder2).commitBid(0, hash2);

      // advance to reveal phase
      await mineBlocks(BIDDING_DURATION);
    });

    it("should reveal a valid bid", async function () {
      await expect(
        auctionHouse
          .connect(bidder1)
          .revealBid(0, bidAmount1, secret1, { value: bidAmount1 })
      )
        .to.emit(auctionHouse, "BidRevealed")
        .withArgs(0, bidder1.address, bidAmount1);
    });

    it("should track highest bidder", async function () {
      await auctionHouse
        .connect(bidder1)
        .revealBid(0, bidAmount1, secret1, { value: bidAmount1 });

      await auctionHouse
        .connect(bidder2)
        .revealBid(0, bidAmount2, secret2, { value: bidAmount2 });

      const auction = await auctionHouse.auctions(0);
      expect(auction.highestBidder).to.equal(bidder2.address);
      expect(auction.highestBid).to.equal(bidAmount2);
    });

    it("should reject reveal with wrong secret", async function () {
      const wrongSecret = ethers.utils.formatBytes32String("wrong");

      await expect(
        auctionHouse
          .connect(bidder1)
          .revealBid(0, bidAmount1, wrongSecret, { value: bidAmount1 })
      ).to.be.revertedWith("Hash mismatch");
    });

    it("should reject reveal with wrong amount", async function () {
      const wrongAmount = ethers.utils.parseEther("999");

      await expect(
        auctionHouse
          .connect(bidder1)
          .revealBid(0, wrongAmount, secret1, { value: wrongAmount })
      ).to.be.revertedWith("Hash mismatch");
    });

    it("should reject reveal if ETH doesn't match", async function () {
      await expect(
        auctionHouse
          .connect(bidder1)
          .revealBid(0, bidAmount1, secret1, {
            value: ethers.utils.parseEther("1"),
          })
      ).to.be.revertedWith("ETH must match amount");
    });

    it("should reject double reveal", async function () {
      await auctionHouse
        .connect(bidder1)
        .revealBid(0, bidAmount1, secret1, { value: bidAmount1 });

      await expect(
        auctionHouse
          .connect(bidder1)
          .revealBid(0, bidAmount1, secret1, { value: bidAmount1 })
      ).to.be.revertedWith("Already revealed");
    });

    it("should reject reveal before reveal phase", async function () {
      // Create a new auction
      await testNFT.mint(seller.address);
      await testNFT.connect(seller).approve(auctionHouse.address, 1);
      await auctionHouse
        .connect(seller)
        .createAuction(testNFT.address, 1, BIDDING_DURATION, REVEAL_DURATION);

      const secret = ethers.utils.formatBytes32String("s");
      const amt = ethers.utils.parseEther("1");
      const hash = getBidHash(amt, secret);
      await auctionHouse.connect(bidder1).commitBid(1, hash);

      // don't advance blocks — still in bidding phase
      await expect(
        auctionHouse
          .connect(bidder1)
          .revealBid(1, amt, secret, { value: amt })
      ).to.be.revertedWith("Reveal not started");
    });
  });

  describe("finalize", function () {
    const secret1 = ethers.utils.formatBytes32String("secret1");
    const secret2 = ethers.utils.formatBytes32String("secret2");
    const bidAmount1 = ethers.utils.parseEther("2");
    const bidAmount2 = ethers.utils.parseEther("3");

    it("should finalize with a winner", async function () {
      await createTestAuction();

      const hash1 = getBidHash(bidAmount1, secret1);
      const hash2 = getBidHash(bidAmount2, secret2);
      await auctionHouse.connect(bidder1).commitBid(0, hash1);
      await auctionHouse.connect(bidder2).commitBid(0, hash2);

      await mineBlocks(BIDDING_DURATION);

      await auctionHouse
        .connect(bidder1)
        .revealBid(0, bidAmount1, secret1, { value: bidAmount1 });
      await auctionHouse
        .connect(bidder2)
        .revealBid(0, bidAmount2, secret2, { value: bidAmount2 });

      await mineBlocks(REVEAL_DURATION);

      const sellerBalBefore = await ethers.provider.getBalance(seller.address);

      await expect(auctionHouse.finalize(0))
        .to.emit(auctionHouse, "AuctionFinalized")
        .withArgs(0, bidder2.address, bidAmount2);

      // NFT should go to winner
      expect(await testNFT.ownerOf(0)).to.equal(bidder2.address);

      // Seller should receive proceeds minus fee
      const sellerBalAfter = await ethers.provider.getBalance(seller.address);
      const fee = bidAmount2.mul(250).div(10000);
      const expectedProceeds = bidAmount2.sub(fee);
      expect(sellerBalAfter.sub(sellerBalBefore)).to.equal(expectedProceeds);
    });

    it("should return NFT to seller if no bids", async function () {
      await createTestAuction();

      await mineBlocks(BIDDING_DURATION + REVEAL_DURATION);

      await auctionHouse.finalize(0);

      expect(await testNFT.ownerOf(0)).to.equal(seller.address);
    });

    it("should revert if already finalized", async function () {
      await createTestAuction();
      await mineBlocks(BIDDING_DURATION + REVEAL_DURATION);
      await auctionHouse.finalize(0);

      await expect(auctionHouse.finalize(0)).to.be.revertedWith(
        "Already finalized"
      );
    });

    it("should revert before reveal phase ends", async function () {
      await createTestAuction();
      await mineBlocks(BIDDING_DURATION); // only past bidding, not reveal

      await expect(auctionHouse.finalize(0)).to.be.revertedWith(
        "Reveal not ended"
      );
    });
  });

  describe("withdraw", function () {
    it("should allow losing bidder to withdraw", async function () {
      await createTestAuction();

      const secret1 = ethers.utils.formatBytes32String("secret1");
      const secret2 = ethers.utils.formatBytes32String("secret2");
      const bidAmount1 = ethers.utils.parseEther("1");
      const bidAmount2 = ethers.utils.parseEther("5");

      await auctionHouse
        .connect(bidder1)
        .commitBid(0, getBidHash(bidAmount1, secret1));
      await auctionHouse
        .connect(bidder2)
        .commitBid(0, getBidHash(bidAmount2, secret2));

      await mineBlocks(BIDDING_DURATION);

      await auctionHouse
        .connect(bidder1)
        .revealBid(0, bidAmount1, secret1, { value: bidAmount1 });
      await auctionHouse
        .connect(bidder2)
        .revealBid(0, bidAmount2, secret2, { value: bidAmount2 });

      await mineBlocks(REVEAL_DURATION);
      await auctionHouse.finalize(0);

      const balBefore = await ethers.provider.getBalance(bidder1.address);

      const tx = await auctionHouse.connect(bidder1).withdraw(0);
      const receipt = await tx.wait();
      const gasCost = receipt.gasUsed.mul(receipt.effectiveGasPrice);

      const balAfter = await ethers.provider.getBalance(bidder1.address);
      expect(balAfter.sub(balBefore).add(gasCost)).to.equal(bidAmount1);
    });

    it("should reject withdrawal from winner", async function () {
      await createTestAuction();

      const secret = ethers.utils.formatBytes32String("s");
      const amt = ethers.utils.parseEther("1");

      await auctionHouse
        .connect(bidder1)
        .commitBid(0, getBidHash(amt, secret));

      await mineBlocks(BIDDING_DURATION);

      await auctionHouse
        .connect(bidder1)
        .revealBid(0, amt, secret, { value: amt });

      await mineBlocks(REVEAL_DURATION);
      await auctionHouse.finalize(0);

      await expect(
        auctionHouse.connect(bidder1).withdraw(0)
      ).to.be.revertedWith("Winner cannot withdraw");
    });

    it("should reject withdrawal before finalization", async function () {
      await createTestAuction();

      const secret = ethers.utils.formatBytes32String("s");
      const amt = ethers.utils.parseEther("1");

      await auctionHouse
        .connect(bidder1)
        .commitBid(0, getBidHash(amt, secret));

      await mineBlocks(BIDDING_DURATION);
      await auctionHouse
        .connect(bidder1)
        .revealBid(0, amt, secret, { value: amt });

      await expect(
        auctionHouse.connect(bidder1).withdraw(0)
      ).to.be.revertedWith("Not finalized");
    });
  });

  describe("fees", function () {
    it("should accumulate fees on finalization", async function () {
      await createTestAuction();

      const secret = ethers.utils.formatBytes32String("s");
      const amt = ethers.utils.parseEther("10");

      await auctionHouse
        .connect(bidder1)
        .commitBid(0, getBidHash(amt, secret));

      await mineBlocks(BIDDING_DURATION);
      await auctionHouse
        .connect(bidder1)
        .revealBid(0, amt, secret, { value: amt });

      await mineBlocks(REVEAL_DURATION);
      await auctionHouse.finalize(0);

      const expectedFee = amt.mul(250).div(10000);
      expect(await auctionHouse.accumulatedFees()).to.equal(expectedFee);
    });

    it("should allow owner to collect fees", async function () {
      await createTestAuction();

      const secret = ethers.utils.formatBytes32String("s");
      const amt = ethers.utils.parseEther("10");

      await auctionHouse
        .connect(bidder1)
        .commitBid(0, getBidHash(amt, secret));

      await mineBlocks(BIDDING_DURATION);
      await auctionHouse
        .connect(bidder1)
        .revealBid(0, amt, secret, { value: amt });
      await mineBlocks(REVEAL_DURATION);
      await auctionHouse.finalize(0);

      const balBefore = await ethers.provider.getBalance(owner.address);
      const tx = await auctionHouse.collectFees();
      const receipt = await tx.wait();
      const gasCost = receipt.gasUsed.mul(receipt.effectiveGasPrice);
      const balAfter = await ethers.provider.getBalance(owner.address);

      const expectedFee = amt.mul(250).div(10000);
      expect(balAfter.sub(balBefore).add(gasCost)).to.equal(expectedFee);
      expect(await auctionHouse.accumulatedFees()).to.equal(0);
    });

    it("should allow owner to change fee", async function () {
      await auctionHouse.setFeePercent(500);
      expect(await auctionHouse.feePercent()).to.equal(500);
    });

    it("should reject fee above max", async function () {
      await expect(auctionHouse.setFeePercent(1001)).to.be.revertedWith(
        "Fee too high"
      );
    });

    it("should reject non-owner setting fee", async function () {
      await expect(
        auctionHouse.connect(bidder1).setFeePercent(100)
      ).to.be.revertedWith("Ownable: caller is not the owner");
    });
  });

  describe("getBidHash", function () {
    it("should return correct hash", async function () {
      const amt = ethers.utils.parseEther("1");
      const secret = ethers.utils.formatBytes32String("test");

      const contractHash = await auctionHouse.getBidHash(amt, secret);
      const localHash = getBidHash(amt, secret);

      expect(contractHash).to.equal(localHash);
    });
  });

  describe("first-reveal-wins ties", function () {
    it("should award to first revealer on tie", async function () {
      await createTestAuction();

      const secret1 = ethers.utils.formatBytes32String("s1");
      const secret2 = ethers.utils.formatBytes32String("s2");
      const tieAmount = ethers.utils.parseEther("5");

      await auctionHouse
        .connect(bidder1)
        .commitBid(0, getBidHash(tieAmount, secret1));
      await auctionHouse
        .connect(bidder2)
        .commitBid(0, getBidHash(tieAmount, secret2));

      await mineBlocks(BIDDING_DURATION);

      // bidder1 reveals first
      await auctionHouse
        .connect(bidder1)
        .revealBid(0, tieAmount, secret1, { value: tieAmount });
      await auctionHouse
        .connect(bidder2)
        .revealBid(0, tieAmount, secret2, { value: tieAmount });

      const auction = await auctionHouse.auctions(0);
      expect(auction.highestBidder).to.equal(bidder1.address);
    });
  });
});
