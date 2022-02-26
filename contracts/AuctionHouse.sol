// SPDX-License-Identifier: MIT
pragma solidity ^0.8.11;

import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "./interfaces/IAuctionHouse.sol";

/// @title AuctionHouse - Sealed-bid (commit-reveal) auction for ERC721 NFTs
/// @notice First-valid-reveal wins ties. ETH is sent during reveal phase.
contract AuctionHouse is IAuctionHouse, Ownable, ReentrancyGuard {
    // Fee in basis points (250 = 2.5%)
    uint256 public feePercent = 250;
    uint256 public constant MAX_FEE = 1000; // 10%
    uint256 public constant FEE_DENOMINATOR = 10000;

    uint256 public accumulatedFees;
    uint256 public nextAuctionId;

    // auctionId => Auction
    mapping(uint256 => Auction) public auctions;

    // auctionId => bidder => Bid
    mapping(uint256 => mapping(address => Bid)) public bids;

    // -- Modifiers --

    modifier onlyDuringBidding(uint256 auctionId) {
        require(block.number < auctions[auctionId].biddingEnd, "Bidding ended");
        _;
    }

    modifier onlyDuringReveal(uint256 auctionId) {
        Auction storage a = auctions[auctionId];
        require(block.number >= a.biddingEnd, "Reveal not started");
        require(block.number < a.revealEnd, "Reveal ended");
        _;
    }

    modifier onlyAfterReveal(uint256 auctionId) {
        require(
            block.number >= auctions[auctionId].revealEnd,
            "Reveal not ended"
        );
        _;
    }

    // -- External functions --

    /// @notice Create a new sealed-bid auction
    /// @dev Caller must have approved this contract for the NFT
    function createAuction(
        address nftContract,
        uint256 tokenId,
        uint256 biddingDuration,
        uint256 revealDuration
    ) external override returns (uint256) {
        require(biddingDuration > 0, "Bidding duration must be > 0");
        require(revealDuration > 0, "Reveal duration must be > 0");

        // Transfer NFT to this contract
        IERC721(nftContract).transferFrom(msg.sender, address(this), tokenId);

        uint256 auctionId = nextAuctionId++;

        auctions[auctionId] = Auction({
            seller: msg.sender,
            nftContract: nftContract,
            tokenId: tokenId,
            biddingEnd: block.number + biddingDuration,
            revealEnd: block.number + biddingDuration + revealDuration,
            highestBidder: address(0),
            highestBid: 0,
            finalized: false
        });

        emit AuctionCreated(
            auctionId,
            msg.sender,
            nftContract,
            tokenId,
            block.number + biddingDuration,
            block.number + biddingDuration + revealDuration
        );

        return auctionId;
    }

    /// @notice Submit a blinded bid commitment
    function commitBid(uint256 auctionId, bytes32 blindedBid)
        external
        override
        onlyDuringBidding(auctionId)
    {
        require(
            bids[auctionId][msg.sender].blindedBid == bytes32(0),
            "Already committed"
        );

        bids[auctionId][msg.sender].blindedBid = blindedBid;

        emit BidCommitted(auctionId, msg.sender);
    }

    /// @notice Reveal a previously committed bid. Must send exact ETH amount.
    function revealBid(
        uint256 auctionId,
        uint256 amt,
        bytes32 secret
    ) external payable override onlyDuringReveal(auctionId) {
        Bid storage bid = bids[auctionId][msg.sender];

        require(bid.blindedBid != bytes32(0), "No commit found");
        require(!bid.revealed, "Already revealed");
        require(msg.value == amt, "ETH must match amount");

        // Verify the hash
        bytes32 hash = keccak256(abi.encodePacked(amt, secret));
        require(hash == bid.blindedBid, "Hash mismatch");

        bid.revealed = true;
        bid.deposit = msg.value;

        // Update highest bid (first valid reveal wins ties)
        Auction storage a = auctions[auctionId];
        if (amt > a.highestBid) {
            a.highestBidder = msg.sender;
            a.highestBid = amt;
        }

        emit BidRevealed(auctionId, msg.sender, amt);
    }

    /// @notice Finalize the auction after reveal phase ends
    /// @dev Anyone can call this. NFT goes to winner or back to seller.
    function finalize(uint256 auctionId)
        external
        override
        onlyAfterReveal(auctionId)
    {
        Auction storage a = auctions[auctionId];
        require(!a.finalized, "Already finalized");

        a.finalized = true;

        if (a.highestBidder != address(0)) {
            // We have a winner
            uint256 fee = (a.highestBid * feePercent) / FEE_DENOMINATOR;
            uint256 sellerProceeds = a.highestBid - fee;
            accumulatedFees += fee;

            // Transfer NFT to winner
            IERC721(a.nftContract).transferFrom(
                address(this),
                a.highestBidder,
                a.tokenId
            );

            // Pay the seller
            (bool sent, ) = payable(a.seller).call{value: sellerProceeds}("");
            require(sent, "Failed to send ETH to seller");

            emit AuctionFinalized(auctionId, a.highestBidder, a.highestBid);
        } else {
            // No valid bids, return NFT to seller
            IERC721(a.nftContract).transferFrom(
                address(this),
                a.seller,
                a.tokenId
            );

            emit AuctionFinalized(auctionId, address(0), 0);
        }
    }

    /// @notice Losing bidders can withdraw their ETH after finalization
    function withdraw(uint256 auctionId) external override nonReentrant {
        Auction storage a = auctions[auctionId];
        require(a.finalized, "Not finalized");

        Bid storage bid = bids[auctionId][msg.sender];
        require(bid.deposit > 0, "Nothing to withdraw");
        require(msg.sender != a.highestBidder, "Winner cannot withdraw");

        uint256 amount = bid.deposit;
        bid.deposit = 0;

        (bool sent, ) = payable(msg.sender).call{value: amount}("");
        require(sent, "Failed to send ETH");

        emit Withdrawal(auctionId, msg.sender, amount);
    }

    // -- View functions --

    /// @notice Helper to compute the bid hash off-chain or on-chain
    function getBidHash(uint256 amount, bytes32 secret)
        external
        pure
        override
        returns (bytes32)
    {
        return keccak256(abi.encodePacked(amount, secret));
    }

    // -- Owner functions --

    // NOTE: should probably add an event for this
    function setFeePercent(uint256 _feePercent) external onlyOwner {
        require(_feePercent <= MAX_FEE, "Fee too high");
        feePercent = _feePercent;
    }

    function collectFees() external onlyOwner {
        uint256 amount = accumulatedFees;
        require(amount > 0, "No fees to collect");
        accumulatedFees = 0;

        (bool sent, ) = payable(owner()).call{value: amount}("");
        require(sent, "Failed to send fees");
    }

    // TODO: add emergency withdrawal function for stuck NFTs
}
